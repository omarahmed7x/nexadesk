import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { RateLimitService } from '../../common/rate-limit.service';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { AccessContextService } from './access-context.service';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';
import { TokenService } from './token.service';

@Module({
  imports: [JwtModule.register({}), MailModule],
  controllers: [AuthController],
  providers: [
    RateLimitService,
    AuthService,
    PasswordService,
    TokenService,
    SessionService,
    AccessContextService,
    JwtAuthGuard,
    PermissionsGuard
  ],
  exports: [
    AuthService,
    PasswordService,
    TokenService,
    SessionService,
    AccessContextService,
    JwtAuthGuard,
    PermissionsGuard
  ]
})
export class AuthModule {}
