import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { RequireAuth } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { AuthService, type AuthResult, type RegisterResult } from './auth.service';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  sessionIdSchema,
  verifyEmailSchema,
  type LoginDto,
  type RegisterDto
} from './dto';
import { ACCESS_COOKIE } from './guards/jwt-auth.guard';

export const REFRESH_COOKIE = 'nexadesk_rt';

function cookieOptions(maxAgeMs?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {})
  };
}

function meta(request: AuthenticatedRequest) {
  return { ip: request.ip, userAgent: request.headers['user-agent'] };
}

@ApiTags('auth')
@RequireAuth()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create an organization and its owner' })
  async register(
    @Body(new ZodValidationPipe(registerSchema)) dto: RegisterDto
  ): Promise<RegisterResult> {
    // Registering creates the organization and sends the confirmation link. It does not
    // sign anybody in: the owner signs in after confirming the address.
    return this.auth.register(dto);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in and receive an access and refresh pair' })
  async login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthResult> {
    const result = await this.auth.login(dto, meta(request));
    this.setCookies(response, result);
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the refresh token and mint a new access token' })
  async refresh(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthResult> {
    const cookies = (request as unknown as { cookies?: Record<string, string> }).cookies;
    const result = await this.auth.refresh(cookies?.[REFRESH_COOKIE], meta(request));
    this.setCookies(response, result);
    return result;
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the current session' })
  async logout(
    @CurrentTenant() tenant: TenantContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    await this.auth.logout(tenant.sessionId, tenant.userId);
    response.clearCookie(ACCESS_COOKIE, cookieOptions());
    response.clearCookie(REFRESH_COOKIE, cookieOptions());
  }

  @Get('me')
  @ApiOperation({ summary: 'The signed-in user, their organization and permissions' })
  me(@CurrentTenant() tenant: TenantContext) {
    return this.auth.me(tenant);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Active sessions for the signed-in user' })
  sessions(@CurrentTenant() tenant: TenantContext) {
    return this.auth.listSessions(tenant.userId);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke one session' })
  async revokeSession(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(sessionIdSchema)) params: { id: string }
  ): Promise<void> {
    await this.auth.revokeSession(tenant.userId, params.id);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  @ApiOperation({ summary: 'Request a reset link. The response is always the same.' })
  async forgotPassword(@Body(new ZodValidationPipe(forgotPasswordSchema)) body: { email: string }): Promise<{ status: string }> {
    await this.auth.forgotPassword(body.email);
    return { status: 'accepted' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Set a new password from a reset token and end every session' })
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: { token: string; password: string }
  ): Promise<void> {
    await this.auth.resetPassword(body.token, body.password);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm an email address from a single-use verification token' })
  async verifyEmail(@Body(new ZodValidationPipe(verifyEmailSchema)) body: { token: string }): Promise<{ status: string; email: string }> {
    const result = await this.auth.verifyEmail(body.token);
    return { status: 'verified', email: result.email };
  }

  @Public()
  @Post('resend-verification')
  @HttpCode(202)
  @ApiOperation({ summary: 'Send the verification link again. The response is always the same.' })
  async resendVerification(
    @Body(new ZodValidationPipe(resendVerificationSchema)) body: { email: string }
  ): Promise<{ status: string }> {
    await this.auth.resendVerification(body.email);
    return { status: 'accepted' };
  }

  private setCookies(response: Response, result: AuthResult): void {
    response.cookie(ACCESS_COOKIE, result.accessToken, cookieOptions(15 * 60 * 1000));
    response.cookie(REFRESH_COOKIE, result.refreshToken, cookieOptions(7 * 24 * 60 * 60 * 1000));
  }
}
