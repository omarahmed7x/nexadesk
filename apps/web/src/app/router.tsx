import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '@/layouts/app-layout';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { TicketsPage } from '@/features/tickets/tickets-page';
import { TicketDetailPage } from '@/features/tickets/ticket-detail-page';
import { ConversationsPage } from '@/features/conversations/conversations-page';
import { CustomersPage } from '@/features/customers/customers-page';
import { DepartmentsPage } from '@/features/departments/departments-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { UsersPage } from '@/features/users/users-page';
import { RolesPage } from '@/features/roles/roles-page';
import { LoginPage } from '@/features/auth/login-page';
import { ForgotPasswordPage } from '@/features/auth/forgot-password-page';
import { ResetPasswordPage } from '@/features/auth/reset-password-page';
import { AcceptInvitationPage } from '@/features/auth/accept-invitation-page';
import { VerifyEmailPage } from '@/features/auth/verify-email-page';
import { SessionsPage } from '@/features/auth/sessions-page';
import { RequireAuth } from '@/features/auth/session';
import { PhasePlaceholderPage } from '@/pages/phase-placeholder-page';
import { NotFoundPage } from '@/pages/not-found-page';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/accept-invitation', element: <AcceptInvitationPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'tickets', element: <TicketsPage /> },
      { path: 'tickets/:id', element: <TicketDetailPage /> },
      { path: 'customers', element: <CustomersPage /> },
      { path: 'users', element: <UsersPage /> },
      { path: 'roles', element: <RolesPage /> },
      { path: 'sessions', element: <SessionsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'departments', element: <DepartmentsPage /> },
      { path: 'conversations', element: <ConversationsPage /> },
      { path: 'conversations/:id', element: <ConversationsPage /> },
      { path: 'knowledge-base', element: <PhasePlaceholderPage /> },
      { path: 'reports', element: <PhasePlaceholderPage /> },
      { path: 'billing', element: <PhasePlaceholderPage /> },
      { path: '*', element: <NotFoundPage /> }
    ]
  }
]);
