import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { validateEnv } from './config/env';
import { PrismaModule } from './database/prisma.module';
import { RedisModule } from './database/redis.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { PermissionsGuard } from './modules/auth/guards/permissions.guard';
import { InvitationsModule } from './modules/invitations/invitations.module';
import { CustomersModule } from './modules/customers/customers.module';
import { AuditModule } from './modules/audit/audit.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { FilesModule } from './modules/files/files.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { RealtimeModule } from './gateways/realtime.module';
import { RealtimePublisherModule } from './gateways/realtime-publisher.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PortalModule } from './modules/portal/portal.module';
import { MailModule } from './modules/mail/mail.module';
import { RolesModule } from './modules/roles/roles.module';
import { UsersModule } from './modules/users/users.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { BillingModule } from './modules/billing/billing.module';
import { PlatformModule } from './modules/platform-admin/platform.module';
import { SettingsModule } from './modules/settings/settings.module';
import { ReportsModule } from './modules/reports/reports.module';
import { TenantContextInterceptor } from './common/interceptors/tenant-context.interceptor';
import { redactUrl } from './common/logging/redact-url';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }),
    AuditModule,
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>('LOG_LEVEL') ?? 'info',
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'res.headers["set-cookie"]',
              'req.body.password',
              'req.body.passwordHash',
              'req.body.refreshToken'
            ],
            censor: '[redacted]'
          },
          // The URL carries invite, verification and reset tokens, so it is rewritten before
          // anything is written: a token in a log is a credential in a retained file.
          serializers: {
            req: (req: { id?: string; method?: string; url?: string; remoteAddress?: string }) => ({
              id: req.id,
              method: req.method,
              url: redactUrl(req.url),
              remoteAddress: req.remoteAddress
            })
          },
          customProps: (req) => ({ requestId: (req as { requestId?: string }).requestId })
        }
      })
    }),
    PrismaModule,
    RedisModule,
    MailModule,
    HealthModule,
    AuthModule,
    UsersModule,
    DashboardModule,
    KnowledgeModule,
    ReportsModule,
    BillingModule,
    PlatformModule,
    SettingsModule,
    RolesModule,
    InvitationsModule,
    CustomersModule,
    DepartmentsModule,
    TicketsModule,
    FilesModule,
    ConversationsModule,
    RealtimePublisherModule,
    NotificationsModule,
    PortalModule,
    RealtimeModule
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Order matters: authenticate, then authorize, then bind the tenant context.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor }
  ]
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
