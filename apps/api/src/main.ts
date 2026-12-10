import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { corsOrigins } from './config/env';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(PinoLogger));
  app.flushLogs();

  const config = app.get(ConfigService);
  const origins = corsOrigins(config.get<string>('CORS_ORIGINS') ?? '');

  // Resend signs the raw bytes of the body, so this one route reads the stream itself before the
  // JSON parser sees it. Registering it here runs it first: Nest installs its parsers at init.
  app.use('/api/v1/webhooks/resend', (request: Request, _response: Response, next: () => void) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      (request as Request & { rawBody?: string }).rawBody = Buffer.concat(chunks).toString('utf8');
      next();
    });
  });
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.enableCors({ origin: origins, credentials: true, exposedHeaders: ['x-request-id'] });
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  if (config.get<string>('NODE_ENV') !== 'production') {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('NexaDesk API')
        .setDescription('Multi-tenant helpdesk platform — Phase 1 foundation')
        .setVersion('0.1.0')
        .addBearerAuth()
        .build()
    );
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = config.get<number>('PORT') ?? 4000;
  await app.listen(port, '0.0.0.0');
  Logger.log(`NexaDesk API listening on http://localhost:${port}/api/v1 (docs: /api/docs)`, 'Bootstrap');
}

void bootstrap();
