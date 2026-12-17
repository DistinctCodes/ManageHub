import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { LoginAttemptsService } from './login-attempts.service';
import { PasswordResetService } from './password-reset.service';
import { PasswordResetController } from './password-reset.controller';

@Module({
  imports: [ConfigModule, TypeOrmModule.forFeature([User, PasswordResetToken])],
  controllers: [PasswordResetController],
  providers: [LoginAttemptsService, PasswordResetService],
  exports: [LoginAttemptsService],
})
export class AuthSessionModule {}
