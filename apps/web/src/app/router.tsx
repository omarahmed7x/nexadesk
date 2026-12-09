import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '@/layouts/app-layout';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { TicketsPage } from '@/features/tickets/tickets-page';
import { CustomersPage } from '@/features/customers/customers-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { PhasePlaceholderPage } from '@/pages/phase-placeholder-page';
import { NotFoundPage } from '@/pages/not-found-page';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'tickets', element: <TicketsPage /> },
      { path: 'customers', element: <CustomersPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'users', element: <PhasePlaceholderPage /> },
      { path: 'departments', element: <PhasePlaceholderPage /> },
      { path: 'conversations', element: <PhasePlaceholderPage /> },
      { path: 'knowledge-base', element: <PhasePlaceholderPage /> },
      { path: 'reports', element: <PhasePlaceholderPage /> },
      { path: 'billing', element: <PhasePlaceholderPage /> },
      { path: '*', element: <NotFoundPage /> }
    ]
  }
]);
