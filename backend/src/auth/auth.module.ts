import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { jwtExpiresIn } from './auth-session.util';
import { AuthSessionModule } from './auth-session.module';
import { User } from './entities/user.entity';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtTokenVerifierService } from './jwt-token-verifier.service';
import { EmailVerificationController } from './email-verification.controller';
import { EmailVerificationService } from './email-verification.service';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    AuthSessionModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: jwtExpiresIn() as any },
      }),
    }),
  ],
  controllers: [AuthController, EmailVerificationController],
  providers: [AuthService, EmailVerificationService, JwtAuthGuard, RolesGuard, JwtTokenVerifierService],
  exports: [JwtModule, JwtAuthGuard, RolesGuard, JwtTokenVerifierService],
})
export class AuthModule {}
