import {
  BookOpen,
  Building2,
  CreditCard,
  FolderOpen,
  LayoutDashboard,
  MessagesSquare,
  PieChart,
  ScrollText,
  Settings,
  ShieldCheck,
  Timer,
  Ticket,
  Users,
  UsersRound,
  type LucideIcon
} from 'lucide-react';
import type { Namespace } from '@/i18n';

export interface NavItem {
  key: string;
  path: string;
  ns: Namespace;
  icon: LucideIcon;
  phase?: string;
}

export interface NavGroup {
  key: string;
  items: NavItem[];
}

/** Sidebar map — docs/09-ui-spec.md §4. Items marked with a phase are honest placeholders, not fake screens. */
export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'main',
    items: [
      { key: 'dashboard', path: '/', ns: 'common', icon: LayoutDashboard },
      { key: 'tickets', path: '/tickets', ns: 'common', icon: Ticket },
      { key: 'customers', path: '/customers', ns: 'common', icon: UsersRound }
    ]
  },
  {
    key: 'workspace',
    items: [
      { key: 'conversations', path: '/conversations', ns: 'common', icon: MessagesSquare },
      { key: 'knowledgeBase', path: '/knowledge-base', ns: 'common', icon: BookOpen },
      { key: 'reports', path: '/reports', ns: 'common', icon: PieChart }
    ]
  },
  {
    key: 'admin',
    items: [
      { key: 'users', path: '/users', ns: 'common', icon: Users },
      { key: 'roles', path: '/roles', ns: 'common', icon: ShieldCheck },
      { key: 'auditLogs', path: '/audit-logs', ns: 'common', icon: ScrollText },
      { key: 'departments', path: '/departments', ns: 'common', icon: Building2 },
      { key: 'sla', path: '/sla', ns: 'common', icon: Timer },
      { key: 'billing', path: '/billing', ns: 'common', icon: CreditCard },
      { key: 'files', path: '/files', ns: 'common', icon: FolderOpen },
      { key: 'settings', path: '/settings', ns: 'common', icon: Settings }
    ]
  }
];

export const FLAT_NAV: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);
