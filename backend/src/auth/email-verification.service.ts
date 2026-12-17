import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { User } from './entities/user.entity';

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  /**
   * Creates a single-use, expiring token. Only its SHA-256 hash is stored.
   * TODO: email the link; until a mail sender exists the raw token is only
   * handed to the delivery hook below and never persisted or returned.
   */
  async sendVerification(userId: string): Promise<void> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.emailVerifiedAt) {
      return;
    }
    const token = randomBytes(32).toString('hex');
    await this.users.update(user.id, {
      emailVerificationTokenHash: hashToken(token),
      emailVerificationExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    });
    this.deliver(user.email, token);
  }

  async verify(token: string): Promise<void> {
    const user = await this.users.findOne({
      where: { emailVerificationTokenHash: hashToken(token ?? '') },
    });
    if (
      !user ||
      !user.emailVerificationExpiresAt ||
      user.emailVerificationExpiresAt.getTime() < Date.now()
    ) {
      throw new BadRequestException('Invalid or expired verification token');
    }
    await this.users.update(
      { id: user.id, emailVerifiedAt: IsNull() },
      {
        emailVerifiedAt: new Date(),
        emailVerificationTokenHash: null,
        emailVerificationExpiresAt: null,
      },
    );
  }

  /** Placeholder for the email sender (not implemented yet). */
  private deliver(email: string, _token: string): void {
    this.logger.warn(`Email sender not configured; verification for ${email} not delivered`);
  }
}
