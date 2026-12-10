import { Controller, HttpCode, Logger, Post, Req, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { verifySignature, WebhookSignatureError } from './resend-webhook.signature';
import { ResendEvent, ResendWebhookService } from './resend-webhook.service';

/**
 * Resend's webhook receiver (docs/13-email-delivery.md §9).
 *
 * Public by necessity - Resend has no session - so the signature is the only thing standing
 * between a stranger and a state change. Without a configured secret the endpoint refuses to
 * act at all rather than trusting whoever calls it.
 */
@Controller('webhooks')
export class ResendWebhookController {
  private readonly logger = new Logger('ResendWebhookController');

  constructor(
    private readonly config: ConfigService,
    private readonly webhooks: ResendWebhookService
  ) {}

  @Public()
  @Post('resend')
  @HttpCode(200)
  async receive(@Req() request: Request, @Res() response: Response): Promise<void> {
    const secret = this.config.get<string>('RESEND_WEBHOOK_SECRET');
    if (!secret) {
      throw new ServiceUnavailableException({
        code: 'WEBHOOK_NOT_CONFIGURED',
        message: 'RESEND_WEBHOOK_SECRET is not set, so webhook events are refused'
      });
    }

    const raw =
      (request as Request & { rawBody?: string }).rawBody ??
      (Buffer.isBuffer(request.body) ? request.body.toString('utf8') : '');
    try {
      verifySignature(
        secret,
        {
          id: request.header('svix-id'),
          timestamp: request.header('svix-timestamp'),
          signature: request.header('svix-signature')
        },
        raw
      );
    } catch (caught) {
      const reason = caught instanceof WebhookSignatureError ? caught.message : 'invalid signature';
      // The reason goes to the log, not to the caller: a probe learns nothing from a 401 body.
      this.logger.warn(`rejected a webhook: ${reason}`);
      throw new UnauthorizedException({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Signature check failed' });
    }

    let event: ResendEvent;
    try {
      event = JSON.parse(raw) as ResendEvent;
    } catch {
      throw new UnauthorizedException({ code: 'WEBHOOK_BODY_INVALID', message: 'Body is not JSON' });
    }

    const result = await this.webhooks.apply(event);
    response.status(200).json({ received: true, applied: result.updated });
  }
}
