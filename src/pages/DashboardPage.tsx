import { useEffect, useState, useCallback } from 'react';
import { RefreshCw, ArrowUpRight, Plus } from 'lucide-react';
import { apiRequest, formatCurrency, formatDate, ROLE_LABELS } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  PageHeader,
  StatMetric,
  StatusText,
  btnSecondaryCls,
  btnPrimaryCls,
} from '../components/ui.tsx';
import type { DashboardData, ModuleKey } from '../types/erp.ts';

const APP_STAGE_ORDER = [
  'Inquiry',
  'Application Review',
  'Stage 1 Audit',
  'Stage 2 Audit',
  'Non-Conformity Closure',
  'Technical Review',
  'Certificate Issued',
];

export function DashboardPage({
  onNavigate,
  onUnreadCount,
}: {
  onNavigate: (mod: ModuleKey) => void;
  onUnreadCount: (count: number) => void;
}) {
  const { user, setCurrency } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<DashboardData>('/api/dashboard');
      setData(res);
      setCurrency(res.currency || 'INR');
      onUnreadCount(res.kpis.unreadNotifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, [onUnreadCount, setCurrency]);

  useEffect(() => {
    load();
  }, [load]);

  const currency = data?.currency || 'INR';
  const k = data?.kpis;
  const maxFinance = Math.max(
    1,
    ...(data?.monthlyFinance || []).map((m) => Math.max(m.billed, m.collected))
  );
  const stageCountMap = new Map((data?.appsByStage || []).map((s) => [s.stage, s.count]));
  const maxStage = Math.max(1, ...(data?.appsByStage || []).map((s) => s.count));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive Dashboard"
        subtitle={
          user?.role === 'partner'
            ? 'Partner-isolated overview of your leads, clients, ISO applications, certificates, and billing.'
            : `Live overview for ${user?.full_name || 'Administrator'} · ${ROLE_LABELS[user?.role || 'admin']} · Real-time SQLite database`
        }
        action={
          <>
            <button type="button" onClick={load} className={btnSecondaryCls} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('leads')}
              className={btnPrimaryCls}
            >
              <Plus className="w-4 h-4" />
              <span>New Lead</span>
            </button>
          </>
        }
      />

      {error && (
        <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Primary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatMetric
          label="Open Sales Pipeline"
          value={k ? formatCurrency(k.pipelineValue, currency) : '—'}
          meta={k ? `${k.openLeads} open leads · ${k.totalLeads} total` : 'Loading…'}
          tone="accent"
        />
        <StatMetric
          label="Active ISO Applications"
          value={k ? k.activeApplications : '—'}
          meta={k ? `${k.totalClients} clients · ${k.activePartners} active partners` : 'Loading…'}
        />
        <StatMetric
          label="Valid Certificates"
          value={k ? k.validCertificates : '—'}
          meta={
            k
              ? `${k.expiringCount} expiring within ${data?.renewalAlertDays ?? 60} days · ${k.totalCertificates} issued`
              : 'Loading…'
          }
          tone={k && k.expiringCount > 0 ? 'warning' : 'positive'}
        />
        <StatMetric
          label="Collected Revenue"
          value={k ? formatCurrency(k.collected, currency) : '—'}
          meta={
            k
              ? `${formatCurrency(k.receivable, currency)} receivable · ${k.overdueInvoices} overdue`
              : 'Loading…'
          }
          tone={k && k.overdueInvoices > 0 ? 'danger' : 'positive'}
        />
      </div>

      {/* Compact Secondary Operations Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
        {[
          { label: 'Pending Quotations', value: k?.pendingQuotesCount ?? 0, mod: 'quotations' as ModuleKey },
          { label: 'Documents Awaiting Review', value: k?.pendingDocsCount ?? 0, mod: 'documents' as ModuleKey },
          { label: 'Open Tasks & Follow-ups', value: k?.openTasksCount ?? 0, mod: 'tasks' as ModuleKey },
          { label: 'Overdue Tasks', value: k?.overdueTasksCount ?? 0, mod: 'tasks' as ModuleKey, danger: (k?.overdueTasksCount ?? 0) > 0 },
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onNavigate(item.mod)}
            className="bg-white px-4 py-3.5 text-left hover:bg-slate-50 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500">{item.label}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-700 transition-colors" />
            </div>
            <p className={`mt-1 text-lg font-semibold font-mono tabular-nums ${item.danger ? 'text-red-700' : 'text-slate-900'}`}>
              {item.value}
            </p>
          </button>
        ))}
      </div>

      {/* Charts Row: Revenue Trend + ISO Application Pipeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Billed vs. Collected Revenue</h2>
              <p className="text-xs text-slate-500 mt-0.5">Last 6 months across active invoices ({currency})</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-300" /> Billed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-700" /> Collected
              </span>
            </div>
          </div>

          <div className="flex-1 flex items-end gap-3 sm:gap-5 min-h-[190px] pt-4 border-b border-slate-100">
            {(data?.monthlyFinance || []).map((m) => {
              const billedPct = Math.round((m.billed / maxFinance) * 100);
              const collPct = Math.round((m.collected / maxFinance) * 100);
              return (
                <div key={m.month} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-1.5 h-[150px]">
                    <div
                      title={`Billed: ${formatCurrency(m.billed, currency)}`}
                      className="w-3.5 sm:w-5 bg-slate-200 rounded-t-xs transition-all"
                      style={{ height: `${m.billed > 0 ? Math.max(6, billedPct) : 2}%` }}
                    />
                    <div
                      title={`Collected: ${formatCurrency(m.collected, currency)}`}
                      className="w-3.5 sm:w-5 bg-blue-700 rounded-t-xs transition-all"
                      style={{ height: `${m.collected > 0 ? Math.max(6, collPct) : 2}%` }}
                    />
                  </div>
                  <span className="text-xs text-slate-500 font-medium pb-2">{m.month}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Total Billed: <strong className="font-mono text-slate-900">{formatCurrency(k?.billed ?? 0, currency)}</strong></span>
            <span>Outstanding: <strong className="font-mono text-slate-900">{formatCurrency(k?.receivable ?? 0, currency)}</strong></span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">ISO Application Stages</h2>
              <p className="text-xs text-slate-500 mt-0.5">Live count by audit workflow stage</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('applications')}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap cursor-pointer"
            >
              View all
            </button>
          </div>

          <div className="space-y-3">
            {APP_STAGE_ORDER.map((stage) => {
              const count = stageCountMap.get(stage) || 0;
              const widthPct = Math.round((count / maxStage) * 100);
              return (
                <div key={stage}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-700 font-medium">{stage}</span>
                    <span className="font-mono tabular-nums text-slate-600">{count}</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-700 rounded-full transition-all"
                      style={{ width: `${count > 0 ? Math.max(4, widthPct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Operational Tables Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent ISO Applications</h2>
            <button
              type="button"
              onClick={() => onNavigate('applications')}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>
          {(data?.recentApplications?.length ?? 0) === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-sm text-slate-600 font-medium">No ISO applications recorded yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Start by adding a client and creating your first certification application.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('clients')}
                className={`${btnSecondaryCls} mt-4 text-xs py-1.5 px-3`}
              >
                Add First Client
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs text-slate-500 bg-slate-50/70">
                    <th className="text-left font-medium px-4 py-2.5">Application</th>
                    <th className="text-left font-medium px-4 py-2.5">Client</th>
                    <th className="text-left font-medium px-4 py-2.5">Standard</th>
                    <th className="text-left font-medium px-4 py-2.5">Stage</th>
                    <th className="text-right font-medium px-4 py-2.5">Fee</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data?.recentApplications.map((app) => (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-800 whitespace-nowrap">
                        {app.application_no}
                      </td>
                      <td className="px-4 py-2.5 text-slate-900 font-medium truncate max-w-[180px]">
                        {app.client_name}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 text-xs whitespace-nowrap">
                        {app.standard}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusText status={app.stage} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs text-slate-800 whitespace-nowrap">
                        {formatCurrency(app.fee_amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="xl:col-span-5 space-y-5">
          {/* Expiring Certificates */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Upcoming Renewals</h2>
              <button
                type="button"
                onClick={() => onNavigate('certificates')}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                Certificates
              </button>
            </div>
            {(data?.expiringCerts?.length ?? 0) === 0 ? (
              <p className="px-5 py-6 text-xs text-slate-500">
                No certificates expiring within the next {data?.renewalAlertDays ?? 60} days.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data?.expiringCerts.map((c) => (
                  <li key={c.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{c.client_name}</p>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono">
                        {c.certificate_no} · {c.standard}
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-amber-700 shrink-0">
                      {formatDate(c.expiry_date)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Upcoming Tasks */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Priority Follow-ups</h2>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                Tasks
              </button>
            </div>
            {(data?.upcomingTasks?.length ?? 0) === 0 ? (
              <p className="px-5 py-6 text-xs text-slate-500">
                No open tasks scheduled. Create follow-ups from the Tasks module.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data?.upcomingTasks.map((t) => (
                  <li key={t.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{t.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {t.module} · {t.priority}
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                      {formatDate(t.due_date)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Quick Module Directory & Free-Tier Stack Notice */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Free-Tier Stack & Module Status</h2>
          <span className="text-xs text-slate-500">Zero paid APIs or billing enabled</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 text-xs text-slate-600">
          <div>
            <p className="font-semibold text-slate-900 mb-1">Database & Persistence</p>
            <p className="leading-relaxed">
              Backed by embedded Node.js SQLite (<span className="font-mono">data/star_erp.db</span>) with relational foreign keys and WAL mode. For multi-region cloud hosting later, migrate the schema to free-tier PostgreSQL (Supabase or Neon) without changing paid subscriptions.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 mb-1">Authentication & Isolation</p>
            <p className="leading-relaxed">
              Since Firebase setup was declined, authentication uses server-side salted scrypt password hashing with hashed session tokens in SQLite. Partner accounts are strictly isolated to their own records on every API route.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 mb-1">Document Storage & Exports</p>
            <p className="leading-relaxed">
              Uploaded audit documents (up to 5 MB each) are stored on local server disk with strict path checks and free CSV exports for reports. For external object storage, Cloudflare R2 or Google Drive offers free tiers.
            </p>
          </div>
        </div>
      </div>

      {/* Recent Audit Activity (Admin / Manager) */}
      {(data?.recentActivity?.length ?? 0) > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Recent Audit Log</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500 bg-slate-50/70">
                  <th className="text-left font-medium px-4 py-2">Timestamp</th>
                  <th className="text-left font-medium px-4 py-2">User</th>
                  <th className="text-left font-medium px-4 py-2">Action</th>
                  <th className="text-left font-medium px-4 py-2">Module</th>
                  <th className="text-left font-medium px-4 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.recentActivity.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 font-mono text-slate-500 whitespace-nowrap">{log.created_at}</td>
                    <td className="px-4 py-2 text-slate-900 font-medium whitespace-nowrap">{log.user_name || 'System'}</td>
                    <td className="px-4 py-2 font-mono text-blue-700 whitespace-nowrap">{log.action}</td>
                    <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{log.entity}</td>
                    <td className="px-4 py-2 text-slate-600 truncate max-w-[300px]">{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
