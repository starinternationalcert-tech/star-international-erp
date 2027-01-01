import { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Target,
  Building2,
  Handshake,
  ClipboardCheck,
  Landmark,
  FileText,
  FileSpreadsheet,
  Wallet,
  Award,
  Users,
  CheckSquare,
  Bell,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS } from '../lib/api.ts';
import type { ModuleKey, UserRole } from '../types/erp.ts';

interface NavItem {
  key: ModuleKey;
  label: string;
  group: string;
  icon: typeof LayoutDashboard;
  roles: UserRole[];
}

export const NAV_ITEMS: NavItem[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    group: 'Overview',
    icon: LayoutDashboard,
    roles: ['admin', 'manager', 'accountant', 'employee', 'partner'],
  },
  {
    key: 'leads',
    label: 'CRM & Leads',
    group: 'Commercial',
    icon: Target,
    roles: ['admin', 'manager', 'employee', 'partner'],
  },
  {
    key: 'clients',
    label: 'Clients',
    group: 'Commercial',
    icon: Building2,
    roles: ['admin', 'manager', 'accountant', 'employee', 'partner'],
  },
  {
    key: 'partners',
    label: 'Partners',
    group: 'Commercial',
    icon: Handshake,
    roles: ['admin', 'manager', 'partner'],
  },
  {
    key: 'quotations',
    label: 'Quotations',
    group: 'Commercial',
    icon: FileSpreadsheet,
    roles: ['admin', 'manager', 'accountant', 'partner'],
  },
  {
    key: 'applications',
    label: 'ISO Applications',
    group: 'Certification',
    icon: ClipboardCheck,
    roles: ['admin', 'manager', 'employee', 'partner'],
  },
  {
    key: 'certification-bodies',
    label: 'Certification Bodies',
    group: 'Certification',
    icon: Landmark,
    roles: ['admin', 'manager', 'employee', 'partner'],
  },
  {
    key: 'documents',
    label: 'Documents',
    group: 'Certification',
    icon: FileText,
    roles: ['admin', 'manager', 'employee', 'partner'],
  },
  {
    key: 'certificates',
    label: 'Certificates',
    group: 'Certification',
    icon: Award,
    roles: ['admin', 'manager', 'accountant', 'employee', 'partner'],
  },
  {
    key: 'finance',
    label: 'Accounts & Finance',
    group: 'Finance & Operations',
    icon: Wallet,
    roles: ['admin', 'manager', 'accountant', 'partner'],
  },
  {
    key: 'tasks',
    label: 'Tasks & Follow-ups',
    group: 'Finance & Operations',
    icon: CheckSquare,
    roles: ['admin', 'manager', 'accountant', 'employee', 'partner'],
  },
  {
    key: 'notifications',
    label: 'Notifications',
    group: 'Finance & Operations',
    icon: Bell,
    roles: ['admin', 'manager', 'accountant', 'employee', 'partner'],
  },
  {
    key: 'reports',
    label: 'Reports',
    group: 'Finance & Operations',
    icon: BarChart3,
    roles: ['admin', 'manager', 'accountant', 'partner'],
  },
  {
    key: 'employees',
    label: 'Employees',
    group: 'Administration',
    icon: Users,
    roles: ['admin', 'manager'],
  },
  {
    key: 'settings',
    label: 'Settings',
    group: 'Administration',
    icon: Settings,
    roles: ['admin'],
  },
];

const GROUPS = ['Overview', 'Commercial', 'Certification', 'Finance & Operations', 'Administration'];

export function Layout({
  activeModule,
  onNavigate,
  unreadNotifications,
  children,
}: {
  activeModule: ModuleKey;
  onNavigate: (mod: ModuleKey) => void;
  unreadNotifications: number;
  children: ReactNode;
}) {
  const { user, companyName, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!user) return null;

  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const currentItem = visibleItems.find((i) => i.key === activeModule) || visibleItems[0];

  function handleSelect(mod: ModuleKey) {
    onNavigate(mod);
    setMobileOpen(false);
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B172A] text-slate-200">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800/90 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded bg-blue-600/20 border border-blue-400/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-blue-400" />
          </div>
          <span className="font-display text-sm font-semibold text-white truncate">Star ERP</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {GROUPS.map((group) => {
          const items = visibleItems.filter((i) => i.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group}>
              <p className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400 tracking-wide">
                {group}
              </p>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleSelect(item.key)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-700 text-white'
                          : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.key === 'notifications' && unreadNotifications > 0 && (
                        <span className="font-mono text-[11px] font-semibold text-white bg-blue-500 px-1.5 py-0.5 rounded">
                          {unreadNotifications > 99 ? '99+' : unreadNotifications}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="p-3.5 border-t border-slate-800/90 shrink-0">
        <div className="px-2 pb-2.5">
          <p className="text-xs font-medium text-white truncate">{user.full_name}</p>
          <p className="text-[11px] text-slate-400 truncate mt-0.5">
            {ROLE_LABELS[user.role] || user.role}
          </p>
        </div>
        <button
          type="button"
          onClick={() => logout()}
          className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800/80 rounded-md transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 fixed inset-y-0 left-0 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full shrink-0 shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 truncate max-w-[240px]">
                {companyName}
              </span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="font-medium text-slate-900 whitespace-nowrap truncate">
                {currentItem?.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {ROLE_LABELS[user.role] || user.role}
              {user.role === 'partner' && user.partner_name ? ` · ${user.partner_name}` : ''}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              aria-label="Notifications"
              className="relative p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-blue-600" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
