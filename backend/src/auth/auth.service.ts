import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { compare, getRounds, hash } from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { Raw, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { BCRYPT_ROUNDS } from './password-hash.util';
import { User } from './entities/user.entity';
import { UserRole } from './enums/user-role.enum';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { AuthResponseDto, AuthUserDto } from './dto/auth-response.dto';
import { RequestUser } from './interfaces/authenticated-request.interface';
import {
  assertRoleChangeAllowed,
  rethrowEmailConflict,
} from './auth-conflict.util';

/**
 * Cost factor every password hash in this service uses (issue #1964). Both
 * the real hashes and the dummy comparison share it, so a lookup hit and a
 * miss cost the same amount of work.
 */

/**
 * A bcrypt hash produced with the same cost factor as real password hashes.
 *
 * Login uses it to burn the same amount of CPU when the email is unknown as
 * when it is known, so response time stops advertising which addresses have
 * accounts (issue #1964). It is generated on first use from random bytes
 * rather than hardcoded; the plaintext is discarded and never compared
 * against a user, so nothing secret is embedded in the source.
 */
let dummyPasswordHash: Promise<string> | undefined;
function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hash(
    randomBytes(32).toString('hex'),
    BCRYPT_ROUNDS,
  );
  return dummyPasswordHash;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.users.findOne({ where: { email } });
    if (existing) {
      // Deliberate decision (issue #1964): registration still answers 409
      // for an already-registered address. Responding identically to a
      // brand-new sign-up would mean never issuing a token from /register at
      // all — i.e. an email-verification (or "you already have an account"
      // notification) flow that this codebase does not have yet. Until that
      // lands, the 409 is kept and the login side is hardened against
      // timing-based enumeration. See auth/README.md.
      throw new ConflictException('Email is already registered');
    }

    const user = await this.users.save(
      this.users.create({
        email,
        passwordHash: await hash(dto.password, BCRYPT_ROUNDS),
      }),
    ).catch(rethrowEmailConflict);
    return this.issueToken(user);
  }

  /**
   * Authenticates a password login and records the successful-login marker.
   *
   * The write is awaited inline rather than fired and forgotten: a login
   * must not succeed while its security timestamp is still unrecorded, or
   * monitoring could miss the authentication event. If persisting the stamp
   * fails, the error propagates and no token is issued; that explicit failure
   * is safer than silently authenticating a user without an audit record.
   * The field is written only after the password comparison succeeds, so a
   * failed lookup or bad password leaves the user's row untouched.
   */
  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.users.findOne({ where: { email } });
    if (!user) {
      // Burn bcrypt-equivalent work against a dummy hash before failing, so
      // an unknown email costs about the same wall-clock time as a known one
      // with a wrong password (issue #1964). Without this, the fast 401 on a
      // missing user (no bcrypt at all) vs the slow 401 on a bad password
      // (~hundreds of ms) lets a caller enumerate registered addresses.
      await compare(dto.password, await getDummyPasswordHash());
      throw new UnauthorizedException('Invalid credentials');
    }

    const ok = await compare(dto.password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (getRounds(user.passwordHash) < BCRYPT_ROUNDS) {
      user.passwordHash = await hash(dto.password, BCRYPT_ROUNDS);
      await this.users.update(user.id, { passwordHash: user.passwordHash });
    }

    const lastLoginAt = new Date();
    await this.users.update(user.id, { lastLoginAt });
    user.lastLoginAt = lastLoginAt;
    return this.issueToken(user);
  }

  /**
   * Ends the caller's session by bumping their global `tokenVersion`
   * (issue #1965). Because the counter is per user, every previously
   * issued token — including a copy the caller no longer controls — stops
   * verifying, not just the cookie that is being cleared.
   */
  async logout(userId: string): Promise<void> {
    await this.bumpTokenVersion(userId);
  }

  /**
   * "Sign out everywhere": the same counter bump as logout, exposed with
   * the explicit intent of revoking every live session at once.
   */
  async signOutEverywhere(userId: string): Promise<void> {
    await this.bumpTokenVersion(userId);
  }

  /**
   * Changes the password and revokes every existing token in the same
   * write, then returns a freshly-minted token so the caller stays signed
   * in on this device while all others are logged out (issue #1965).
   */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<AuthResponseDto> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }

    const ok = await compare(dto.currentPassword, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    user.passwordHash = await hash(dto.newPassword, BCRYPT_ROUNDS);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    const saved = await this.users.save(user);
    return this.issueToken(saved);
  }

  /**
   * Admin role change. A role is baked into the token as a claim, so the
   * version is bumped in the same write to force affected users to
   * re-authenticate and pick up their new role (issue #1965).
   */
  async updateUserRole(
    userId: string,
    role: UserRole,
    actorId?: string,
  ): Promise<User> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    assertRoleChangeAllowed({
      actorId: actorId ?? '',
      targetId: user.id,
      currentRole: user.role,
      newRole: role,
      adminCount: await this.users.count({ where: { role: UserRole.ADMIN } }),
    });
    user.role = role;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    return this.users.save(user);
  }

  /**
   * Restores the session client-side (issue #1973): the HttpOnly cookie
   * cannot be read by the frontend, so `GET /auth/me` is the only way to
   * learn who is signed in and with which role. A revoked token never gets
   * this far (the guard's verifier rejects it), so a hit means "logged in".
   */
  async me(currentUser: RequestUser): Promise<AuthUserDto> {
    const user = await this.users.findOne({ where: { id: currentUser.id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return { id: user.id, email: user.email, role: user.role };
  }

  async searchUsers(query: string): Promise<AuthUserDto[]> {
    const term = query.trim().toLowerCase();
    if (term.length < 2) {
      return [];
    }

    const users = await this.users.find({
      select: { id: true, email: true, role: true },
      where: {
        email: Raw((alias) => `LOWER(${alias}) LIKE :search ESCAPE '\\'`, {
          search: `%${term.replace(/[\\%_]/g, '\\$&')}%`,
        }),
      },
      order: { email: 'ASC' },
      take: 20,
    });
    return users.map((user) => ({
      id: user.id,
      email: user.email,
      role: user.role,
    }));
  }

  private async bumpTokenVersion(userId: string): Promise<void> {
    await this.users.increment({ id: userId }, 'tokenVersion', 1);
  }

  private async issueToken(user: User): Promise<AuthResponseDto> {
    return {
      accessToken: await this.jwtService.signAsync({
        sub: user.id,
        role: user.role,
        tokenVersion: user.tokenVersion ?? 0,
      }),
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    };
  }
}
