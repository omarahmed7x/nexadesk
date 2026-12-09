import { Prisma } from '@prisma/client';
import { TENANT_MODELS } from './tenant-models';

describe('tenant model registry', () => {
  it('lists every Prisma model that carries an organizationId', () => {
    const fromSchema = Prisma.dmmf.datamodel.models
      .filter((model) => model.fields.some((field) => field.name === 'organizationId'))
      .map((model) => model.name)
      .sort();

    expect(fromSchema).toEqual([...TENANT_MODELS].sort());
  });

  it('never registers a model that has no organizationId', () => {
    for (const name of TENANT_MODELS) {
      const model = Prisma.dmmf.datamodel.models.find((entry) => entry.name === name);
      expect({ name, found: Boolean(model) }).toEqual({ name, found: true });
      expect({ name, scoped: model?.fields.some((field) => field.name === 'organizationId') }).toEqual({
        name,
        scoped: true
      });
    }
  });
});
