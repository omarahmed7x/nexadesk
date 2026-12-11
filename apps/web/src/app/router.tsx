import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from '@/layouts/app-layout';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { TicketsPage } from '@/features/tickets/tickets-page';
import { TicketDetailPage } from '@/features/tickets/ticket-detail-page';
import { ConversationsPage } from '@/features/conversations/conversations-page';
import { CustomersPage } from '@/features/customers/customers-page';
import { DepartmentsPage } from '@/features/departments/departments-page';
import { KnowledgeBasePage } from '@/features/knowledge-base/knowledge-base-page';
import { KnowledgeArticlePage } from '@/features/knowledge-base/knowledge-article-page';
import { BillingPage } from '@/features/billing/billing-page';
import { ReportsPage } from '@/features/reports/reports-page';
import { SlaPoliciesPage } from '@/features/sla/sla-policies-page';
import { SlaPolicyPage } from '@/features/sla/sla-policy-page';
import { SlaBreachesPage } from '@/features/sla/sla-breaches-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { UsersPage } from '@/features/users/users-page';
import { RolesPage } from '@/features/roles/roles-page';
import { LoginPage } from '@/features/auth/login-page';
import { ForgotPasswordPage } from '@/features/auth/forgot-password-page';
import { ResetPasswordPage } from '@/features/auth/reset-password-page';
import { AcceptInvitationPage } from '@/features/auth/accept-invitation-page';
import { VerifyEmailPage } from '@/features/auth/verify-email-page';
import { SessionsPage } from '@/features/auth/sessions-page';
import { AuditLogPage } from '@/features/audit/audit-log-page';
import { RequireAuth } from '@/features/auth/session';
import { PhasePlaceholderPage } from '@/pages/phase-placeholder-page';
import { NotFoundPage } from '@/pages/not-found-page';
import { PortalSessionProvider, RequirePortalAuth } from '@/features/portal/portal-session';
import { PortalLayout } from '@/features/portal/portal-layout';
import { PortalLoginPage } from '@/features/portal/portal-login-page';
import { PortalAcceptPage } from '@/features/portal/portal-accept-page';
import { PortalResetPage } from '@/features/portal/portal-reset-page';
import { PortalTicketsPage } from '@/features/portal/portal-tickets-page';
import { PortalTicketPage } from '@/features/portal/portal-ticket-page';
import { PortalProfilePage } from '@/features/portal/portal-profile-page';
import { PortalHelpArticlePage, PortalHelpPage } from '@/features/portal/portal-help-pages';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/accept-invitation', element: <AcceptInvitationPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  {
    path: '/portal',
    element: (
      <PortalSessionProvider>
        <RequirePortalAuth>
          <PortalLayout />
        </RequirePortalAuth>
      </PortalSessionProvider>
    ),
    children: [
      { index: true, element: <PortalTicketsPage /> },
      { path: 'tickets/:id', element: <PortalTicketPage /> },
      { path: 'help', element: <PortalHelpPage /> },
      { path: 'help/:slug', element: <PortalHelpArticlePage /> },
      { path: 'profile', element: <PortalProfilePage /> }
    ]
  },
  {
    path: '/portal/login',
    element: (
      <PortalSessionProvider>
        <PortalLoginPage />
      </PortalSessionProvider>
    )
  },
  {
    path: '/portal/accept',
    element: (
      <PortalSessionProvider>
        <PortalAcceptPage />
      </PortalSessionProvider>
    )
  },
  {
    path: '/portal/reset',
    element: (
      <PortalSessionProvider>
        <PortalResetPage />
      </PortalSessionProvider>
    )
  },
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
      { path: 'audit-logs', element: <AuditLogPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'departments', element: <DepartmentsPage /> },
      { path: 'sla', element: <SlaPoliciesPage /> },
      { path: 'sla/breaches', element: <SlaBreachesPage /> },
      { path: 'sla/:id', element: <SlaPolicyPage /> },
      { path: 'conversations', element: <ConversationsPage /> },
      { path: 'conversations/:id', element: <ConversationsPage /> },
      { path: 'knowledge-base', element: <KnowledgeBasePage /> },
      { path: 'knowledge-base/:id', element: <KnowledgeArticlePage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'reports/tickets', element: <ReportsPage /> },
      { path: 'reports/sla', element: <ReportsPage /> },
      { path: 'billing', element: <BillingPage /> },
      { path: 'billing/plans', element: <BillingPage /> },
      { path: 'billing/invoices', element: <BillingPage /> },
      { path: '*', element: <NotFoundPage /> }
    ]
  }
]);
