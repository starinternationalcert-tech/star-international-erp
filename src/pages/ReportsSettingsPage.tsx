import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { Download, Save } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile, formatCurrency } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  PageHeader,
  FormField,
  TableSkeleton,
  inputCls,
  btnPrimaryCls,
  btnSecondaryCls,
} from '../components/ui.tsx';
import type { ReportsSummary, Settings } from '../types/erp.ts';

// ============================================================================
// REPORTS & EXPORTS
// ============================================================================

export function ReportsPage({
  onToast,
}: {
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { currency, user } = useAuth();
  const [summary, setSummary] = useState<ReportsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ReportsSummary>('/api/reports/summary');
      setSummary(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    load();
  }, [load]);

  const exports = [
    { key: 'leads', label: 'CRM Leads CSV' },
    { key: 'clients', label: 'Clients Register CSV' },
    { key: 'applications', label: 'ISO Applications CSV' },
    { key: 'invoices', label: 'Invoices Ledger CSV' },
    { key: 'certificates', label: 'Certificates Register CSV' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Analytics"
        subtitle="Real-time SQL summaries and free CSV exports scoped strictly by your role permissions."
      />

      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Export Operational Data (Free CSV)</h2>
        <div className="flex flex-wrap gap-2">
          {exports.map((ex) => (
            <button
              key={ex.key}
              type="button"
              onClick={() =>
                downloadAuthenticatedFile(`/api/reports/export/${ex.key}`, `star-erp-${ex.key}.csv`).catch((e) =>
                  onToast('error', e.message)
                )
              }
              className={btnSecondaryCls}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{ex.label}</span>
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={4} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Leads by Source</h2>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs text-slate-500 bg-slate-50/70">
                  <th className="text-left font-medium px-4 py-2">Source</th>
                  <th className="text-right font-medium px-4 py-2">Leads</th>
                  <th className="text-right font-medium px-4 py-2">Est. Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(summary?.leadsBySource || []).length === 0 ? (
                  <tr><td colSpan={3} className="px-4 py-6 text-center text-xs text-slate-500">No leads data yet.</td></tr>
                ) : (
                  summary?.leadsBySource.map((r) => (
                    <tr key={r.source}>
                      <td className="px-4 py-2.5 text-slate-900">{r.source}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs">{r.count}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs">{formatCurrency(r.value, currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Applications by Certification Body</h2>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs text-slate-500 bg-slate-50/70">
                  <th className="text-left font-medium px-4 py-2">Certification Body</th>
                  <th className="text-right font-medium px-4 py-2">Applications</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(summary?.appsByCb || []).length === 0 ? (
                  <tr><td colSpan={2} className="px-4 py-6 text-center text-xs text-slate-500">No application data yet.</td></tr>
                ) : (
                  summary?.appsByCb.map((r) => (
                    <tr key={r.cb_name}>
                      <td className="px-4 py-2.5 text-slate-900">{r.cb_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs">{r.count}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {user?.role !== 'partner' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden lg:col-span-2">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Partner Revenue Performance</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs text-slate-500 bg-slate-50/70">
                      <th className="text-left font-medium px-4 py-2">Channel</th>
                      <th className="text-right font-medium px-4 py-2">Applications</th>
                      <th className="text-right font-medium px-4 py-2">Billed</th>
                      <th className="text-right font-medium px-4 py-2">Collected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(summary?.revenueByPartner || []).length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">No partner billing records yet.</td></tr>
                    ) : (
                      summary?.revenueByPartner.map((r) => (
                        <tr key={r.partner_name}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{r.partner_name}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs">{r.applications}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs">{formatCurrency(r.billed, currency)}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs text-emerald-700">{formatCurrency(r.collected, currency)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SETTINGS & FREE-TIER INFRASTRUCTURE
// ============================================================================

export function SettingsPage({
  onToast,
}: {
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { setCompanyName, setCurrency } = useAuth();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [pwForm, setPwForm] = useState({ current_password: '', new_password: '' });

  useEffect(() => {
    apiRequest<{ settings: Settings }>('/api/settings')
      .then((res) => setSettings(res.settings))
      .catch((err) => onToast('error', err instanceof Error ? err.message : 'Failed to load settings.'));
  }, [onToast]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ settings: Settings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      setCompanyName(res.settings.company_name);
      setCurrency(res.settings.currency);
      onToast('success', 'Organization settings saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePassword(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/change-password', { method: 'POST', body: JSON.stringify(pwForm) });
      setPwForm({ current_password: '', new_password: '' });
      onToast('success', 'Password updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Password update failed.');
    }
  }

  if (!settings) return <TableSkeleton rows={5} cols={2} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Configure Star International Certification Services branding, numbering prefixes, currency, and security."
      />

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <h2 className="text-sm font-semibold text-slate-900">Organization & Document Numbering</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Company Name" required>
            <input required value={settings.company_name} onChange={(e) => setSettings({ ...settings, company_name: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Primary Email">
            <input type="email" value={settings.email} onChange={(e) => setSettings({ ...settings, email: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Phone">
            <input value={settings.phone} onChange={(e) => setSettings({ ...settings, phone: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Website">
            <input value={settings.website} onChange={(e) => setSettings({ ...settings, website: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Address" className="sm:col-span-2">
            <input value={settings.address} onChange={(e) => setSettings({ ...settings, address: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Default Currency">
            <select value={settings.currency} onChange={(e) => setSettings({ ...settings, currency: e.target.value })} className={inputCls}>
              {['INR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'SGD', 'AUD', 'CAD'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </FormField>
          <FormField label="Default Tax Rate (%)">
            <input type="number" min="0" max="100" step="0.1" value={settings.default_tax_rate} onChange={(e) => setSettings({ ...settings, default_tax_rate: Number(e.target.value) })} className={inputCls} />
          </FormField>
          <FormField label="Quotation Prefix">
            <input value={settings.quote_prefix} onChange={(e) => setSettings({ ...settings, quote_prefix: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Invoice Prefix">
            <input value={settings.invoice_prefix} onChange={(e) => setSettings({ ...settings, invoice_prefix: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Certificate Prefix">
            <input value={settings.certificate_prefix} onChange={(e) => setSettings({ ...settings, certificate_prefix: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Renewal Alert Window (Days)">
            <input type="number" min="7" max="365" value={settings.renewal_alert_days} onChange={(e) => setSettings({ ...settings, renewal_alert_days: Number(e.target.value) })} className={inputCls} />
          </FormField>
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={saving} className={btnPrimaryCls}>
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving…' : 'Save Settings'}</span>
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handlePassword} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Change Your Password</h2>
          <FormField label="Current Password" required>
            <input type="password" required value={pwForm.current_password} onChange={(e) => setPwForm({ ...pwForm, current_password: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="New Password (min 8 chars)" required>
            <input type="password" required minLength={8} value={pwForm.new_password} onChange={(e) => setPwForm({ ...pwForm, new_password: e.target.value })} className={inputCls} />
          </FormField>
          <button type="submit" className={btnSecondaryCls}>Update Password</button>
        </form>

        <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-600 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Free-Tier Hosting & Upgrade Alternatives</h2>
          <p>
            This ERP is intentionally configured with zero paid APIs, plugins, or automatic billing:
          </p>
          <ul className="list-disc pl-4 space-y-1.5 leading-relaxed">
            <li><strong className="text-slate-800">Database:</strong> Built-in Node.js SQLite (`data/star_erp.db`). Free alternative for cloud hosting: Supabase Free Tier (500 MB Postgres) or Neon Free Tier.</li>
            <li><strong className="text-slate-800">Authentication:</strong> Server-side salted scrypt + hashed session tokens. Firebase Auth Spark tier remains an optional free alternative if you choose to enable it later.</li>
            <li><strong className="text-slate-800">Email Alerts:</strong> Paid SMTP services are disabled; free alternative: Brevo free tier (300 emails/day) or Resend free tier (100 emails/day).</li>
            <li><strong className="text-slate-800">Source Backup:</strong> Push regularly to a private GitHub Free repository.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
