import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermissions, RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { TICKET_STATUSES } from './domain/ticket-state.machine';
import {
  TicketsService,
  type TicketActivityRow,
  type TicketAttachmentRow,
  type TicketTagRef,
  type TicketTagRow,
  type TicketList,
  type TicketMessageRow,
  type TicketRow
} from './tickets.service';

const createSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().min(1).max(20000),
  customerId: z.string().uuid(),
  departmentId: z.string().uuid().nullish(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional()
});
const listQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(TICKET_STATUSES).optional(),
  assignedToMe: z.coerce.boolean().optional(),
  tagId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0)
});
const messageSchema = z.object({
  body: z.string().trim().min(1).max(20000),
  isInternal: z.boolean().default(false)
});
const statusSchema = z.object({
  status: z.enum(TICKET_STATUSES),
  reason: z.string().trim().max(500).nullish(),
  version: z.number().int().min(0)
});
const assignSchema = z.object({ membershipId: z.string().uuid().nullable() });
const prioritySchema = z.object({
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  version: z.number().int().min(0)
});
const idSchema = z.object({ id: z.string().uuid() });
const attachmentParamsSchema = z.object({ id: z.string().uuid(), attachmentId: z.string().uuid() });
const tagSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).nullish()
});
const tagSetSchema = z.object({ tagIds: z.array(z.string().uuid()).max(20) });

@ApiTags('tickets')
@Controller('tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @RequirePermissions('tickets.view')
  @ApiOperation({ summary: 'Tickets of the current organization' })
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listQuerySchema)) query: {
      search?: string;
      status?: (typeof TICKET_STATUSES)[number];
      assignedToMe?: boolean;
      tagId?: string;
      limit: number;
      offset: number;
    }
  ): Promise<TicketList> {
    return this.tickets.list(tenant, query);
  }

  @Post()
  @RequirePermissions('tickets.create')
  @ApiOperation({ summary: 'Open a ticket' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createSchema)) body: z.infer<typeof createSchema>
  ): Promise<TicketRow> {
    return this.tickets.create(tenant, body);
  }

  @Get('tags')
  @RequirePermissions('tickets.view')
  listTags(@CurrentTenant() tenant: TenantContext): Promise<TicketTagRow[]> {
    return this.tickets.listTags(tenant);
  }

  @Post('tags')
  @RequirePermissions('tickets.update')
  createTag(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(tagSchema)) body: { name: string; color?: string | null }
  ): Promise<TicketTagRow> {
    return this.tickets.createTag(tenant, body);
  }

  @Get(':id')
  @RequirePermissions('tickets.view')
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<TicketRow & { description: string; firstResponseAt: Date | null }> {
    return this.tickets.get(tenant, params.id);
  }

  @Get(':id/messages')
  @RequirePermissions('tickets.view')
  listMessages(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<TicketMessageRow[]> {
    return this.tickets.listMessages(tenant, params.id, true);
  }

  @Get(':id/activity')
  @RequirePermissions('tickets.view')
  listActivity(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<TicketActivityRow[]> {
    return this.tickets.listActivity(tenant, params.id);
  }

  @Post(':id/messages')
  @HttpCode(201)
  @RequirePermissions('tickets.view')
  addMessage(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(messageSchema)) body: z.infer<typeof messageSchema>
  ): Promise<TicketMessageRow> {
    return this.tickets.addMessage(tenant, params.id, body);
  }

  @Patch(':id/status')
  @RequirePermissions('tickets.view')
  changeStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(statusSchema)) body: z.infer<typeof statusSchema>
  ): Promise<TicketRow & { description: string; firstResponseAt: Date | null }> {
    return this.tickets.changeStatus(tenant, params.id, body);
  }

  @Patch(':id/priority')
  @RequirePermissions('tickets.update')
  changePriority(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(prioritySchema)) body: z.infer<typeof prioritySchema>
  ): Promise<TicketRow> {
    return this.tickets.changePriority(tenant, params.id, body);
  }

  @Get(':id/attachments')
  @RequirePermissions('tickets.view')
  listAttachments(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<TicketAttachmentRow[]> {
    return this.tickets.listAttachments(tenant, params.id);
  }

  @Post(':id/attachments')
  @HttpCode(201)
  @RequirePermissions('tickets.attachment.upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  uploadAttachment(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined
  ): Promise<TicketAttachmentRow> {
    if (!file) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file under the field named file' });
    }
    return this.tickets.addAttachment(tenant, params.id, {
      originalName: file.originalname,
      mimeType: file.mimetype || 'application/octet-stream',
      body: file.buffer
    });
  }

  @Get(':id/attachments/:attachmentId/download')
  @RequirePermissions('tickets.view')
  async downloadAttachment(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(attachmentParamsSchema)) params: { id: string; attachmentId: string },
    @Res({ passthrough: true }) response: Response
  ): Promise<StreamableFile> {
    const file = await this.tickets.readAttachment(tenant, params.id, params.attachmentId);
    response.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(file.name)}"`
    });
    return new StreamableFile(file.body);
  }

  @Patch(':id/tags')
  @RequirePermissions('tickets.update')
  setTags(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(tagSetSchema)) body: { tagIds: string[] }
  ): Promise<TicketTagRef[]> {
    return this.tickets.setTicketTags(tenant, params.id, body.tagIds);
  }

  @Patch(':id/assign')
  @RequireAnyPermissions('tickets.assign', 'tickets.assign.self')
  assign(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(assignSchema)) body: z.infer<typeof assignSchema>
  ): Promise<TicketRow & { description: string; firstResponseAt: Date | null }> {
    return this.tickets.assign(tenant, params.id, body.membershipId);
  }
}
