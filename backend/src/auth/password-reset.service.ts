import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { hash } from 'bcrypt';
import { createHash } from 'crypto';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { createPasswordResetToken } from './login-lockout.util';

const TOKEN_TTL_MS = 30 * 60_000;

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PasswordResetToken)
    private readonly tokens: Repository<PasswordResetToken>,
  ) {}

  /** Never reveals whether the email exists. */
  async request(rawEmail: string): Promise<void> {
    const user = await this.users.findOne({
      where: { email: rawEmail.trim().toLowerCase() },
    });
    if (!user) return;
    const { token, tokenHash } = createPasswordResetToken();
    await this.tokens.save(
      this.tokens.create({
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
        usedAt: null,
      }),
    );
    // No email sender exists yet; deliver `token` from here once one does.
    if (process.env.NODE_ENV !== 'production') {
      this.logger.debug(`Password reset token for ${user.email}: ${token}`);
    }
  }

  async reset(token: string, newPassword: string): Promise<void> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await this.tokens.findOne({
      where: { tokenHash, usedAt: IsNull(), expiresAt: MoreThan(new Date()) },
    });
    // Claim the token atomically so it is single-use.
    const claimed = row
      ? await this.tokens.update(
          { id: row.id, usedAt: IsNull() },
          { usedAt: new Date() },
        )
      : null;
    if (!row || !claimed?.affected) {
      throw new BadRequestException('Invalid or expired token');
    }
    const user = await this.users.findOne({ where: { id: row.userId } });
    if (!user) throw new BadRequestException('Invalid or expired token');
    user.passwordHash = await hash(newPassword, 12);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await this.users.save(user);
  }
}
