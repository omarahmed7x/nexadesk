import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import {
  ConversationsService,
  type ConversationDetail,
  type ConversationList,
  type ConversationMessageRow,
  type MessageAttachmentRow
} from './conversations.service';

const listQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['open', 'closed', 'archived']).optional(),
  unreadOnly: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0)
});
const createSchema = z.object({
  subject: z.string().trim().max(200).nullish(),
  customerId: z.string().uuid().nullish(),
  ticketId: z.string().uuid().nullish(),
  channel: z.enum(['web', 'email', 'chat', 'whatsapp', 'api']).optional()
});
const messageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().datetime().optional()
});
const sendSchema = z.object({
  body: z.string().trim().min(1).max(20000),
  clientMessageId: z.string().trim().min(1).max(80).nullish(),
  messageType: z.enum(['text', 'system']).optional(),
  fileIds: z.array(z.string().uuid()).max(10).optional()
});
const readSchema = z.object({ lastMessageId: z.string().uuid().nullish() });
const assignSchema = z.object({ membershipId: z.string().uuid().nullable() });
const idSchema = z.object({ id: z.string().uuid() });
const attachmentParamsSchema = z.object({ id: z.string().uuid(), attachmentId: z.string().uuid() });

@ApiTags('conversations')
@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  @RequirePermissions('conversations.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listQuerySchema))
    query: { search?: string; status?: 'open' | 'closed' | 'archived'; unreadOnly?: boolean; limit: number; offset: number }
  ): Promise<ConversationList> {
    return this.conversations.list(tenant, query);
  }

  @Post()
  @RequirePermissions('conversations.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createSchema))
    body: { subject?: string | null; customerId?: string | null; ticketId?: string | null; channel?: 'web' | 'email' | 'chat' | 'whatsapp' | 'api' }
  ): Promise<ConversationDetail> {
    return this.conversations.create(tenant, body);
  }

  @Get(':id')
  @RequirePermissions('conversations.view')
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<ConversationDetail> {
    return this.conversations.get(tenant, params.id);
  }

  @Get(':id/messages')
  @RequirePermissions('conversations.view')
  messages(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Query(new ZodValidationPipe(messageQuerySchema)) query: { limit: number; before?: string }
  ): Promise<{ items: ConversationMessageRow[]; hasMore: boolean }> {
    return this.conversations.messages(tenant, params.id, query);
  }

  @Post(':id/attachments')
  @HttpCode(201)
  @RequirePermissions('conversations.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  uploadAttachment(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined
  ): Promise<MessageAttachmentRow & { fileId: string }> {
    if (!file) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file under the field named file' });
    }
    return this.conversations.uploadAttachment(tenant, params.id, {
      originalName: file.originalname,
      mimeType: file.mimetype || 'application/octet-stream',
      body: file.buffer
    });
  }

  @Get(':id/attachments/:attachmentId/download')
  @RequirePermissions('conversations.view')
  async downloadAttachment(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(attachmentParamsSchema)) params: { id: string; attachmentId: string },
    @Res({ passthrough: true }) response: Response
  ): Promise<StreamableFile> {
    const file = await this.conversations.readAttachment(tenant, params.id, params.attachmentId);
    response.set({
      'content-type': file.mimeType,
      'content-disposition': `attachment; filename="${encodeURIComponent(file.name)}"`
    });
    return new StreamableFile(file.body);
  }

  @Post(':id/messages')
  @RequirePermissions('conversations.create')
  send(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(sendSchema))
    body: { body: string; clientMessageId?: string | null; messageType?: 'text' | 'system' }
  ): Promise<{ message: ConversationMessageRow; duplicate: boolean }> {
    return this.conversations.send(tenant, params.id, body);
  }

  @Post(':id/read')
  @RequirePermissions('conversations.view')
  markRead(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(readSchema)) body: { lastMessageId?: string | null }
  ): Promise<{ unreadCount: number }> {
    return this.conversations.markRead(tenant, params.id, body.lastMessageId ?? null);
  }

  @Post(':id/assign')
  @RequirePermissions('conversations.assign')
  assign(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(assignSchema)) body: { membershipId: string | null }
  ): Promise<ConversationDetail> {
    return this.conversations.assign(tenant, params.id, body.membershipId);
  }

  @Post(':id/close')
  @RequirePermissions('conversations.close')
  close(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<ConversationDetail> {
    return this.conversations.close(tenant, params.id);
  }
}
