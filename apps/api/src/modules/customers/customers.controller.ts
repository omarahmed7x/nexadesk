import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { CustomersService, type CustomerInput, type CustomerList, type CustomerRow } from './customers.service';

const customerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254).nullish(),
  phone: z.string().trim().min(5).max(32).nullish(),
  companyName: z.string().trim().max(120).nullish(),
  type: z.enum(['individual', 'company']).optional(),
  status: z.enum(['active', 'inactive', 'blocked']).optional()
});
const updateSchema = customerSchema.partial();
const filterQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'inactive', 'blocked']).optional()
});
const listQuerySchema = filterQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0)
});
const noteSchema = z.object({ body: z.string().trim().min(1).max(5000) });
const idSchema = z.object({ id: z.string().uuid() });

@ApiTags('customers')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'Customers of the current organization' })
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listQuerySchema)) query: { search?: string; status?: string; limit: number; offset: number }
  ): Promise<CustomerList> {
    return this.customers.list(tenant, query);
  }

  @Get('export.csv')
  @RequirePermissions('customers.export')
  @ApiOperation({ summary: 'The current customer list as a CSV download' })
  async exportCsv(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(filterQuerySchema)) query: { search?: string; status?: string },
    @Res({ passthrough: true }) response: Response
  ): Promise<string> {
    const file = await this.customers.exportCsv(tenant, query);
    response.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file.filename}"`
    });
    return file.body;
  }

  @Get(':id')
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'One customer' })
  get(@CurrentTenant() tenant: TenantContext, @Param(new ZodValidationPipe(idSchema)) params: { id: string }): Promise<CustomerRow> {
    return this.customers.get(tenant, params.id);
  }

  @Post()
  @RequirePermissions('customers.create')
  @ApiOperation({ summary: 'Create a customer' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(customerSchema)) body: CustomerInput
  ): Promise<CustomerRow> {
    return this.customers.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'Update a customer' })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(updateSchema)) body: Partial<CustomerInput>
  ): Promise<CustomerRow> {
    return this.customers.update(tenant, params.id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('customers.deactivate')
  @ApiOperation({ summary: 'Soft delete a customer' })
  async deactivate(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<void> {
    await this.customers.deactivate(tenant, params.id);
  }

  @Get(':id/notes')
  @RequirePermissions('customers.note.view')
  @ApiOperation({ summary: 'Notes written about one customer' })
  listNotes(@CurrentTenant() tenant: TenantContext, @Param(new ZodValidationPipe(idSchema)) params: { id: string }) {
    return this.customers.listNotes(tenant, params.id);
  }

  @Post(':id/notes')
  @RequirePermissions('customers.note.create')
  @ApiOperation({ summary: 'Add a note about one customer' })
  addNote(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(noteSchema)) body: { body: string }
  ) {
    return this.customers.addNote(tenant, params.id, body.body);
  }
}
