import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
  type TicketRow,
  type TicketListQuery,
  type BulkAction,
  type BulkResult,
  type SavedTicketFilterRow,
  type TicketFilterQuery
} from './tickets.service';

const createSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().min(1).max(20000),
  customerId: z.string().uuid(),
  departmentId: z.string().uuid().nullish(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional()
});
const priorityEnum = z.enum(['low', 'normal', 'high', 'urgent']);
/** The filters the list, the CSV export and a saved filter all understand. */
const filterQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(TICKET_STATUSES).optional(),
  priority: priorityEnum.optional(),
  departmentId: z.string().uuid().optional(),
  assignedToMe: z.coerce.boolean().optional(),
  tagId: z.string().uuid().optional()
});
const listQuerySchema = filterQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0)
});
const savedFilterSchema = z.object({
  name: z.string().trim().min(1).max(60),
  query: filterQuerySchema
});
const bulkSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assign'),
    ticketIds: z.array(z.string().uuid()).min(1).max(50),
    membershipId: z.string().uuid().nullable()
  }),
  z.object({
    action: z.literal('status'),
    ticketIds: z.array(z.string().uuid()).min(1).max(50),
    status: z.enum(TICKET_STATUSES),
    reason: z.string().trim().max(500).nullish()
  }),
  z.object({
    action: z.literal('priority'),
    ticketIds: z.array(z.string().uuid()).min(1).max(50),
    priority: priorityEnum
  }),
  z.object({
    action: z.literal('department'),
    ticketIds: z.array(z.string().uuid()).min(1).max(50),
    departmentId: z.string().uuid().nullable()
  })
]);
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
    @Query(new ZodValidationPipe(listQuerySchema)) query: TicketListQuery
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

  @Get('export.csv')
  @RequirePermissions('tickets.export')
  @ApiOperation({ summary: 'The current ticket list as a CSV download' })
  async exportCsv(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(filterQuerySchema)) query: TicketFilterQuery,
    @Res({ passthrough: true }) response: Response
  ): Promise<string> {
    const file = await this.tickets.exportCsv(tenant, query);
    response.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file.filename}"`
    });
    return file.body;
  }

  @Get('filters')
  @RequirePermissions('tickets.view')
  @ApiOperation({ summary: 'The saved ticket filters of the signed-in member' })
  listFilters(@CurrentTenant() tenant: TenantContext): Promise<SavedTicketFilterRow[]> {
    return this.tickets.listFilters(tenant);
  }

  @Post('filters')
  @HttpCode(201)
  @RequirePermissions('tickets.filters.save')
  @ApiOperation({ summary: 'Save the current filters under a name' })
  createFilter(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(savedFilterSchema)) body: { name: string; query: TicketFilterQuery }
  ): Promise<SavedTicketFilterRow> {
    return this.tickets.createFilter(tenant, body);
  }

  @Delete('filters/:id')
  @HttpCode(204)
  @RequirePermissions('tickets.filters.save')
  @ApiOperation({ summary: "Delete one of the caller's saved filters" })
  async deleteFilter(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<void> {
    await this.tickets.deleteFilter(tenant, params.id);
  }

  @Post('bulk')
  @HttpCode(200)
  @RequirePermissions('tickets.bulk')
  @ApiOperation({ summary: 'Apply one action to many tickets, reporting per ticket' })
  bulk(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(bulkSchema)) body: BulkAction & { ticketIds: string[] }
  ): Promise<BulkResult> {
    return this.tickets.bulk(tenant, body.ticketIds, body);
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

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('tickets.delete')
  @ApiOperation({ summary: 'Archive a ticket: it leaves the working lists and keeps its history' })
  async archive(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<void> {
    await this.tickets.archive(tenant, params.id);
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
