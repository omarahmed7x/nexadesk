import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { router } from './router';
import { useUiStore } from '@/stores/ui.store';
import { SessionProvider } from '@/features/auth/session';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } }
});

/** Keeps i18next in step with the persisted locale, including the language set on first load. */
function LocaleBridge(): null {
  const { i18n } = useTranslation();
  const locale = useUiStore((state) => state.locale);

  useEffect(() => {
    if (i18n.language !== locale) void i18n.changeLanguage(locale);
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<string>).detail;
      if (next && i18n.language !== next) void i18n.changeLanguage(next);
    };
    document.addEventListener('nexadesk:locale', onChange);
    return () => document.removeEventListener('nexadesk:locale', onChange);
  }, [i18n, locale]);

  return null;
}

export function App(): React.ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <LocaleBridge />
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>
  );
}
