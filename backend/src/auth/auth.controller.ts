import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { AuthResponseDto, AuthUserDto } from './dto/auth-response.dto';
import { Response, CookieOptions } from 'express';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { RequestUser } from './interfaces/authenticated-request.interface';
import { UserRole } from './enums/user-role.enum';
import { withoutAccessToken } from './auth-response.util';
import { jwtExpiresInMs } from './auth-session.util';
import { LoginAttemptsService } from './login-attempts.service';

const COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: jwtExpiresInMs(),
  ...(process.env.COOKIE_DOMAIN ? { domain: process.env.COOKIE_DOMAIN } : {}),
} as const;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly loginAttempts: LoginAttemptsService,
  ) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a local account and issue a JWT' })
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<AuthResponseDto, 'accessToken'>> {
    const result = await this.authService.register(dto);
    res.cookie('accessToken', result.accessToken, COOKIE_OPTIONS);
    return withoutAccessToken(result);
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Login with email/password and issue a JWT' })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<AuthResponseDto, 'accessToken'>> {
    const result = await this.loginAttempts.run(dto.email, () =>
      this.authService.login(dto),
    );
    res.cookie('accessToken', result.accessToken, COOKIE_OPTIONS);
    return withoutAccessToken(result);
  }

  @Get('users/search')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: search users by email' })
  async searchUsers(@Query('email') email = ''): Promise<AuthUserDto[]> {
    return this.authService.searchUsers(email);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'Return the authenticated user (id, email, role) so the client can restore a session from the HttpOnly cookie without exposing it to JavaScript',
  })
  async me(@CurrentUser() currentUser: RequestUser): Promise<AuthUserDto> {
    return this.authService.me(currentUser);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'Log out: revoke outstanding tokens (bump tokenVersion) and clear the cookie',
  })
  async logout(
    @CurrentUser() currentUser: RequestUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logout(currentUser.id);
    res.clearCookie('accessToken', COOKIE_OPTIONS);
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Sign out everywhere: revoke every token issued to this user',
  })
  async logoutAll(
    @CurrentUser() currentUser: RequestUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.signOutEverywhere(currentUser.id);
    res.clearCookie('accessToken', COOKIE_OPTIONS);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'Change the password, revoke all existing tokens, and issue a fresh one',
  })
  async changePassword(
    @CurrentUser() currentUser: RequestUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<AuthResponseDto, 'accessToken'>> {
    const result = await this.authService.changePassword(currentUser.id, dto);
    res.cookie('accessToken', result.accessToken, COOKIE_OPTIONS);
    return withoutAccessToken(result);
  }

  @Patch('users/:id/role')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: 'Admin: change a user role and revoke their outstanding tokens',
  })
  async updateUserRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRoleDto,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<{ id: string; role: UserRole }> {
    const user = await this.authService.updateUserRole(
      id,
      dto.role,
      currentUser.id,
    );
    return { id: user.id, role: user.role };
  }
}
