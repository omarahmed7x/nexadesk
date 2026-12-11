import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger
} from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * One error envelope for the whole API (docs/07-api.md §1):
 * { error: { code, message, details?, requestId } }
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { requestId?: string }>();

    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = exception instanceof HttpException ? exception.getResponse() : undefined;

    const { code, message, details } = normalise(status, payload, exception);
    if (status >= 500) {
      this.logger.error(`${request.method} ${request.url} -> ${status} ${message}`, (exception as Error)?.stack);
    }

    response.status(status).json({
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        requestId: request.requestId ?? null
      }
    });
  }
}

function normalise(
  status: number,
  payload: unknown,
  exception: unknown
): { code: string; message: string; details?: unknown } {
  if (typeof payload === 'string') return { code: defaultCode(status), message: payload };
  if (payload && typeof payload === 'object') {
    const body = payload as Record<string, unknown>;
    const rawMessage = body.message;
    const message = Array.isArray(rawMessage)
      ? 'Validation failed'
      : typeof rawMessage === 'string'
        ? rawMessage
        : defaultCode(status);
    return {
      code: typeof body.code === 'string' ? body.code : defaultCode(status),
      message,
      // A validation failure carries the field list; any other thrown payload may carry its own
      // structured details (the plan-limit refusal sends used/limit/plan).
      details: Array.isArray(rawMessage) ? rawMessage : (body.details as unknown)
    };
  }
  return {
    code: defaultCode(status),
    message: status >= 500 ? 'Internal server error' : (exception as Error)?.message ?? 'Error'
  };
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return 'VALIDATION_FAILED';
    case 401:
      return 'AUTH_REQUIRED';
    case 403:
      return 'PERMISSION_DENIED';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'ERROR';
  }
}
