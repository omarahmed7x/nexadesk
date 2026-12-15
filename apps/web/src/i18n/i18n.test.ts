import { resources, NAMESPACES } from './index';

type Json = { [key: string]: Json | string };

// Keys may themselves contain dots (permission labels are keyed by permission code),
// so collect path/value pairs while walking instead of re-walking a dotted path.
function flattenPairs(value: Json, prefix = ''): Array<[string, string]> {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof child === 'string' ? [[path, child] as [string, string]] : flattenPairs(child, path);
  });
}

function flatten(value: Json, prefix = ''): string[] {
  return flattenPairs(value, prefix).map(([path]) => path);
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
        const empty = flattenPairs(resources[locale][ns] as Json)
          .filter(([, raw]) => raw.trim() === '')
          .map(([path]) => path);
        expect({ ns, locale, empty }).toEqual({ ns, locale, empty: [] });
      }
    }
  });
});
