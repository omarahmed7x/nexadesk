import { resources, NAMESPACES } from './index';

type Json = { [key: string]: Json | string };

function flatten(value: Json, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof child === 'string' ? [path] : flatten(child, path);
  });
}

describe('i18n resources', () => {
  it('ships every namespace in both locales', () => {
    for (const ns of NAMESPACES) {
      expect(resources.ar[ns]).toBeDefined();
      expect(resources.en[ns]).toBeDefined();
    }
  });

  it('has exactly the same keys in Arabic and English', () => {
    for (const ns of NAMESPACES) {
      const ar = flatten(resources.ar[ns] as Json).sort();
      const en = flatten(resources.en[ns] as Json).sort();
      expect({ ns, keys: ar }).toEqual({ ns, keys: en });
    }
  });

  it('has no empty strings', () => {
    for (const ns of NAMESPACES) {
      for (const locale of ['ar', 'en'] as const) {
        const values = flatten(resources[locale][ns] as Json);
        const empty = values.filter((path) => {
          const raw = path.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown>)[part], resources[locale][ns]);
          return typeof raw === 'string' && raw.trim() === '';
        });
        expect({ ns, locale, empty }).toEqual({ ns, locale, empty: [] });
      }
    }
  });
});
