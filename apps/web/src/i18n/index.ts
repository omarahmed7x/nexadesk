import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import arCommon from './locales/ar/common.json';
import arDashboard from './locales/ar/dashboard.json';
import arTickets from './locales/ar/tickets.json';
import arCustomers from './locales/ar/customers.json';
import arUsers from './locales/ar/users.json';
import arRoles from './locales/ar/roles.json';
import arDepartments from './locales/ar/departments.json';
import arConversations from './locales/ar/conversations.json';
import arKnowledgeBase from './locales/ar/knowledgeBase.json';
import arNotifications from './locales/ar/notifications.json';
import arReports from './locales/ar/reports.json';
import arBilling from './locales/ar/billing.json';
import arSettings from './locales/ar/settings.json';
import arSla from './locales/ar/sla.json';
import arAuth from './locales/ar/auth.json';
import arValidation from './locales/ar/validation.json';
import arPortal from './locales/ar/portal.json';
import arAudit from './locales/ar/audit.json';
import arPlatform from './locales/ar/platform.json';
import enCommon from './locales/en/common.json';
import enDashboard from './locales/en/dashboard.json';
import enTickets from './locales/en/tickets.json';
import enCustomers from './locales/en/customers.json';
import enUsers from './locales/en/users.json';
import enRoles from './locales/en/roles.json';
import enDepartments from './locales/en/departments.json';
import enConversations from './locales/en/conversations.json';
import enKnowledgeBase from './locales/en/knowledgeBase.json';
import enNotifications from './locales/en/notifications.json';
import enReports from './locales/en/reports.json';
import enBilling from './locales/en/billing.json';
import enSettings from './locales/en/settings.json';
import enSla from './locales/en/sla.json';
import enAuth from './locales/en/auth.json';
import enValidation from './locales/en/validation.json';
import enPortal from './locales/en/portal.json';
import enAudit from './locales/en/audit.json';
import enPlatform from './locales/en/platform.json';
import enFiles from './locales/en/files.json';
import arFiles from './locales/ar/files.json';

export const NAMESPACES = [
  'common',
  'auth',
  'dashboard',
  'tickets',
  'customers',
  'users',
  'roles',
  'departments',
  'conversations',
  'knowledgeBase',
  'notifications',
  'reports',
  'billing',
  'settings',
  'sla',
  'validation',
  'portal',
  'audit',
  'platform',
  'files'
] as const;

export type Namespace = (typeof NAMESPACES)[number];
export type Locale = 'ar' | 'en';
export const LOCALES: Locale[] = ['ar', 'en'];
export const DEFAULT_NS: Namespace = 'common';

export const resources = {
  ar: {
    common: arCommon,
    auth: arAuth,
    dashboard: arDashboard,
    tickets: arTickets,
    customers: arCustomers,
    users: arUsers,
    roles: arRoles,
    departments: arDepartments,
    conversations: arConversations,
    knowledgeBase: arKnowledgeBase,
    notifications: arNotifications,
    reports: arReports,
    billing: arBilling,
    settings: arSettings,
    sla: arSla,
    validation: arValidation,
    portal: arPortal,
    audit: arAudit,
    platform: arPlatform,
    files: arFiles
  },
  en: {
    common: enCommon,
    auth: enAuth,
    dashboard: enDashboard,
    tickets: enTickets,
    customers: enCustomers,
    users: enUsers,
    roles: enRoles,
    departments: enDepartments,
    conversations: enConversations,
    knowledgeBase: enKnowledgeBase,
    notifications: enNotifications,
    reports: enReports,
    billing: enBilling,
    settings: enSettings,
    sla: enSla,
    validation: enValidation,
    portal: enPortal,
    audit: enAudit,
    platform: enPlatform,
    files: enFiles
  }
} as const;

void i18n.use(initReactI18next).init({
  resources,
  lng: 'ar',
  fallbackLng: 'en',
  defaultNS: DEFAULT_NS,
  ns: NAMESPACES as unknown as string[],
  interpolation: { escapeValue: false },
  returnNull: false
});

export default i18n;
