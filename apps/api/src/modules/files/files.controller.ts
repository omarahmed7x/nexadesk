import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { FilesService, type StoredFileRow } from './files.service';

const listQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
const idSchema = z.object({ id: z.string().uuid() });

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Get()
  @RequirePermissions('files.upload')
  @ApiOperation({ summary: 'Files stored for this organization' })
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listQuerySchema)) query: { limit: number }
  ): Promise<StoredFileRow[]> {
    return this.files.list(tenant, query.limit);
  }

  @Post()
  @HttpCode(201)
  @RequirePermissions('files.upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Store a file in the organization library' })
  upload(
    @CurrentTenant() tenant: TenantContext,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined
  ): Promise<StoredFileRow> {
    if (!file) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file under the field named file' });
    }
    return this.files.upload(tenant, {
      originalName: file.originalname,
      mimeType: file.mimetype || 'application/octet-stream',
      body: file.buffer
    });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('files.delete')
  @ApiOperation({ summary: 'Delete a file that nothing is attached to' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<void> {
    await this.files.remove(tenant, params.id);
  }
}
