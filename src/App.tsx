import { useState, useEffect, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { apiRequest } from './lib/api.ts';
import { Layout, NAV_ITEMS } from './components/Layout.tsx';
import { ToastBanner } from './components/ui.tsx';
import { AuthView } from './pages/AuthView.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { LeadsPage, ClientsPage } from './pages/CrmPage.tsx';
import {
  PartnersPage,
  CertificationBodiesPage,
  ApplicationsPage,
  CertificatesPage,
} from './pages/CertificationPage.tsx';
import { QuotationsPage, FinancePage } from './pages/FinancePage.tsx';
import {
  DocumentsPage,
  EmployeesPage,
  TasksPage,
  NotificationsPage,
} from './pages/OperationsPage.tsx';
import { ReportsPage, SettingsPage } from './pages/ReportsSettingsPage.tsx';
import type { Lookups, ModuleKey } from './types/erp.ts';

const EMPTY_LOOKUPS: Lookups = {
  clients: [],
  partners: [],
  certificationBodies: [],
  employees: [],
  applications: [],
  partnerPricing: [],
};

function ErpShell() {
  const { user, loading } = useAuth();
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [lookups, setLookups] = useState<Lookups>(EMPTY_LOOKUPS);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const showToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4000);
  }, []);

  const loadLookups = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<Lookups>('/api/lookups');
      setLookups(res);
    } catch {
      // ignore transient errors; individual pages surface failures
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadLookups();
      // Reset to dashboard if current module not allowed for user role
      const allowed = NAV_ITEMS.some((i) => i.key === activeModule && i.roles.includes(user.role));
      if (!allowed) setActiveModule('dashboard');
    } else {
      setLookups(EMPTY_LOOKUPS);
      setUnreadNotifications(0);
      setActiveModule('dashboard');
    }
  }, [user, loadLookups, activeModule]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading Star International Certification Services ERP…
      </div>
    );
  }

  if (!user) {
    return <AuthView />;
  }

  function renderModule() {
    switch (activeModule) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActiveModule} onUnreadCount={setUnreadNotifications} />;
      case 'leads':
        return <LeadsPage lookups={lookups} onLookupsChange={loadLookups} onToast={showToast} />;
      case 'clients':
        return <ClientsPage lookups={lookups} onLookupsChange={loadLookups} onToast={showToast} />;
      case 'partners':
        return <PartnersPage onLookupsChange={loadLookups} onToast={showToast} />;
      case 'certification-bodies':
        return <CertificationBodiesPage onLookupsChange={loadLookups} onToast={showToast} />;
      case 'applications':
        return <ApplicationsPage lookups={lookups} onLookupsChange={loadLookups} onToast={showToast} />;
      case 'documents':
        return <DocumentsPage lookups={lookups} onToast={showToast} />;
      case 'quotations':
        return <QuotationsPage lookups={lookups} onToast={showToast} />;
      case 'finance':
        return <FinancePage lookups={lookups} onToast={showToast} />;
      case 'certificates':
        return <CertificatesPage lookups={lookups} onToast={showToast} />;
      case 'employees':
        return <EmployeesPage lookups={lookups} onLookupsChange={loadLookups} onToast={showToast} />;
      case 'tasks':
        return <TasksPage lookups={lookups} onToast={showToast} />;
      case 'notifications':
        return <NotificationsPage onUnreadChange={setUnreadNotifications} onToast={showToast} />;
      case 'reports':
        return <ReportsPage onToast={showToast} />;
      case 'settings':
        return <SettingsPage onToast={showToast} />;
      default:
        return <DashboardPage onNavigate={setActiveModule} onUnreadCount={setUnreadNotifications} />;
    }
  }

  return (
    <Layout
      activeModule={activeModule}
      onNavigate={setActiveModule}
      unreadNotifications={unreadNotifications}
    >
      {renderModule()}
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ErpShell />
    </AuthProvider>
  );
}
