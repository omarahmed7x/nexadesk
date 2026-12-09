/**
 * Tailwind preset shared by every app.
 * Colours are NOT defined here: they live in apps/web/src/styles/tokens.css
 * as CSS variables, so light/dark and RTL stay in one place (design-system.md §2.2).
 */
export default {
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        'surface-2': 'var(--bg-surface-2)',
        elevated: 'var(--bg-elevated)',
        border: { DEFAULT: 'var(--border-subtle)', strong: 'var(--border-strong)' },
        content: {
          DEFAULT: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          muted: 'var(--text-muted)',
          onPrimary: 'var(--text-on-primary)'
        },
        primary: {
          50: 'var(--color-primary-50)', 100: 'var(--color-primary-100)', 200: 'var(--color-primary-200)',
          400: 'var(--color-primary-400)', 500: 'var(--color-primary-500)', 600: 'var(--color-primary-600)',
          700: 'var(--color-primary-700)', 900: 'var(--color-primary-900)'
        },
        success: 'var(--color-success)',
        warning: 'var(--color-warning)',
        danger: 'var(--color-danger)',
        info: 'var(--color-info)'
      },
      borderRadius: { sm: '4px', md: '6px', lg: '8px', xl: '12px', '2xl': '16px' },
      fontFamily: {
        sans: ['Inter', 'IBM Plex Sans Arabic', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace']
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.2,0,0,1)', inout: 'cubic-bezier(0.4,0,0.2,1)' },
      transitionDuration: { fast: '120ms', base: '180ms', slow: '240ms' }
    }
  }
};
