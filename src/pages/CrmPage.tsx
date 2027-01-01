import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { Plus, ArrowRightLeft, Pencil, Trash2, Download } from 'lucide-react';
import {
  apiRequest,
  downloadAuthenticatedFile,
  formatCurrency,
  formatDate,
  ISO_STANDARDS,
} from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  PageHeader,
  SearchInput,
  SegmentedFilter,
  StatusText,
  Modal,
  FormField,
  EmptyState,
  TableSkeleton,
  inputCls,
  btnPrimaryCls,
  btnSecondaryCls,
  btnDangerGhostCls,
} from '../components/ui.tsx';
import type { Lead, Client, Lookups } from '../types/erp.ts';

const LEAD_STAGES = ['All', 'New', 'Contacted', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost'];
const LEAD_STATUSES = ['All', 'Pending', 'Active'];
const SOURCE_OPTIONS = ['Through partner', 'Through inbound', 'Cold outreach'];

function normalizeSource(raw?: string, hasPartner?: boolean): string {
  if (raw === 'Through partner' || raw === 'Through inbound' || raw === 'Cold outreach') return raw;
  if (hasPartner || raw === 'Partner') return 'Through partner';
  if (raw === 'Cold Outreach') return 'Cold outreach';
  return 'Through inbound';
}

export function LeadsPage({
  lookups,
  onLookupsChange,
  onToast,
}: {
  lookups: Lookups;
  onLookupsChange: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { user, currency, hasRole } = useAuth();
  const [rows, setRows] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [leadStatusFilter, setLeadStatusFilter] = useState('All');
  const [stage, setStage] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [activatingId, setActivatingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    company_name: '',
    contact_person: '',
    email: '',
    phone: '',
    country: '',
    source: 'Through inbound',
    standard: 'ISO 9001:2015',
    estimated_value: '0',
    stage: 'New',
    lead_status: 'Pending' as 'Pending' | 'Active',
    partner_id: '',
    assigned_to: '',
    next_follow_up: '',
    notes: '',
  });

  function resolvePartnerPrice(partnerIdStr: string, standard: string): number | null {
    const pid = Number(partnerIdStr);
    if (!pid) return null;
    const match = lookups.partnerPricing.find((pp) => pp.partner_id === pid && pp.standard === standard);
    return match ? match.base_price : null;
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (leadStatusFilter !== 'All') qs.set('lead_status', leadStatusFilter);
      if (stage !== 'All') qs.set('stage', stage);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ data: Lead[] }>(`/api/leads?${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load leads.');
    } finally {
      setLoading(false);
    }
  }, [leadStatusFilter, stage, search, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    const defaultPartnerId = user?.role === 'partner' && user.partner_id ? String(user.partner_id) : '';
    const defaultStandard = 'ISO 9001:2015';
    const presetPrice = defaultPartnerId ? resolvePartnerPrice(defaultPartnerId, defaultStandard) : null;
    setForm({
      company_name: '',
      contact_person: '',
      email: '',
      phone: '',
      country: '',
      source: user?.role === 'partner' ? 'Through partner' : 'Through inbound',
      standard: defaultStandard,
      estimated_value: presetPrice !== null ? String(presetPrice) : '0',
      stage: 'New',
      lead_status: 'Pending',
      partner_id: defaultPartnerId,
      assigned_to: '',
      next_follow_up: '',
      notes: '',
    });
    setModalOpen(true);
  }

  function openEdit(lead: Lead) {
    setEditing(lead);
    setForm({
      company_name: lead.company_name,
      contact_person: lead.contact_person,
      email: lead.email,
      phone: lead.phone,
      country: lead.country,
      source: normalizeSource(lead.source, Boolean(lead.partner_id)),
      standard: lead.standard,
      estimated_value: String(lead.estimated_value),
      stage: lead.stage,
      lead_status: lead.lead_status === 'Active' || lead.stage === 'Won' ? 'Active' : 'Pending',
      partner_id: lead.partner_id ? String(lead.partner_id) : '',
      assigned_to: lead.assigned_to ? String(lead.assigned_to) : '',
      next_follow_up: lead.next_follow_up || '',
      notes: lead.notes,
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        stage: form.lead_status === 'Active' ? 'Won' : form.stage === 'Won' ? 'Negotiation' : form.stage,
        partner_id: form.source === 'Through partner' ? form.partner_id : '',
        estimated_value: Number(form.estimated_value) || 0,
      };
      if (editing) {
        const res = await apiRequest<{ activated?: boolean; client_code?: string; application_no?: string }>(
          `/api/leads/${editing.id}`,
          { method: 'PUT', body: JSON.stringify(payload) }
        );
        if (res.activated && res.client_code && res.application_no) {
          onToast('success', `Lead activated! Added to Clients (${res.client_code}) & ISO Applications (${res.application_no}).`);
        } else {
          onToast('success', 'Lead updated.');
        }
        onLookupsChange();
      } else {
        const res = await apiRequest<{ activated?: boolean; client_code?: string; application_no?: string }>(
          '/api/leads',
          { method: 'POST', body: JSON.stringify(payload) }
        );
        if (res.activated && res.client_code && res.application_no) {
          onToast('success', `Lead created as Active! Added to Clients (${res.client_code}) & ISO Applications (${res.application_no}).`);
          onLookupsChange();
        } else if (form.next_follow_up) {
          onToast('success', 'Lead added and follow-up scheduled in Tasks & Follow-ups.');
        } else {
          onToast('success', 'Lead added as Pending.');
        }
      }
      setModalOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save lead.');
    }
  }

  async function handleQuickStatusChange(lead: Lead, nextStatus: 'Pending' | 'Active') {
    const currentStatus = lead.lead_status === 'Active' || lead.stage === 'Won' ? 'Active' : 'Pending';
    if (nextStatus === currentStatus) return;
    setActivatingId(lead.id);
    try {
      const res = await apiRequest<{ activated?: boolean; client_code?: string; application_no?: string }>(
        `/api/leads/${lead.id}`,
        { method: 'PUT', body: JSON.stringify({ lead_status: nextStatus }) }
      );
      if (nextStatus === 'Active') {
        if (res.client_code && res.application_no) {
          onToast('success', `Added ${lead.company_name} to Clients (${res.client_code}) & ISO Applications (${res.application_no}).`);
        } else {
          onToast('success', 'Lead marked Active.');
        }
        onLookupsChange();
      } else {
        onToast('success', 'Lead status set to Pending.');
      }
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update lead status.');
    } finally {
      setActivatingId(null);
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/leads/${id}`, { method: 'DELETE' });
      onToast('success', 'Lead removed.');
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="CRM & Leads"
        subtitle="Add leads as Pending. Switch to Active when the client purchases a certificate to automatically create their Client and ISO Application records."
        action={
          <>
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/reports/export/leads', 'star-erp-leads.csv').catch((e) =>
                  onToast('error', e.message)
                )
              }
              className={btnSecondaryCls}
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>
            <button type="button" onClick={openNew} className={btnPrimaryCls}>
              <Plus className="w-4 h-4" />
              <span>Add Lead</span>
            </button>
          </>
        }
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SegmentedFilter options={LEAD_STATUSES} value={leadStatusFilter} onChange={setLeadStatusFilter} />
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <select
            aria-label="Filter by pipeline stage"
            value={stage}
            onChange={(e) => setStage(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            {LEAD_STAGES.map((s) => (
              <option key={s} value={s}>{s === 'All' ? 'All stages' : s}</option>
            ))}
          </select>
          <SearchInput value={search} onChange={setSearch} placeholder="Search company, contact, ISO…" />
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No leads match your filter"
          description="Add your first lead as Pending. When they purchase a certificate, switch it to Active to auto-create the client and ISO application."
          actionLabel="Add First Lead"
          onAction={openNew}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Organization</th>
                  <th className="text-left font-medium px-4 py-2.5">Contact</th>
                  <th className="text-left font-medium px-4 py-2.5">Standard</th>
                  <th className="text-left font-medium px-4 py-2.5">Lead Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Value</th>
                  <th className="text-left font-medium px-4 py-2.5">Follow-up</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((lead) => {
                  const isActive = lead.lead_status === 'Active' || lead.stage === 'Won';
                  return (
                    <tr key={lead.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{lead.company_name}</p>
                        <p className="text-xs text-slate-500">
                          {lead.country || '—'} · {lead.source}
                          {lead.partner_name ? ` · ${lead.partner_name}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-slate-800">{lead.contact_person}</p>
                        <p className="text-xs text-slate-500">{lead.email || lead.phone || '—'}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        <p>{lead.standard}</p>
                        <div className="mt-0.5"><StatusText status={lead.stage} /></div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <select
                            aria-label={`Lead status for ${lead.company_name}`}
                            value={isActive ? 'Active' : 'Pending'}
                            disabled={activatingId === lead.id}
                            onChange={(e) => handleQuickStatusChange(lead, e.target.value as 'Pending' | 'Active')}
                            className={`text-xs font-medium px-2 py-1 rounded border cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-600/20 ${
                              isActive
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-amber-50 border-amber-200 text-amber-800'
                            }`}
                          >
                            <option value="Pending">Pending</option>
                            <option value="Active">Active</option>
                          </select>
                          {(lead.converted_client_code || lead.converted_application_no) && (
                            <span className="font-mono text-[11px] text-slate-500">
                              {[lead.converted_client_code, lead.converted_application_no].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-900 whitespace-nowrap">
                        {formatCurrency(lead.estimated_value, currency)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {formatDate(lead.next_follow_up)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {!isActive && (
                            <button
                              type="button"
                              disabled={activatingId === lead.id}
                              onClick={() => handleQuickStatusChange(lead, 'Active')}
                              title="Mark Active & create Client + ISO Application"
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer disabled:opacity-50"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              <span>Activate</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(lead)}
                            aria-label="Edit lead"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {hasRole('admin', 'manager') && (
                            <button
                              type="button"
                              onClick={() => handleDelete(lead.id)}
                              aria-label="Delete lead"
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={modalOpen} title={editing ? 'Edit Lead' : 'New CRM Lead'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Company Name" required>
            <input required value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Contact Person" required>
            <input required value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className={inputCls} />
          </FormField>
          <FormField
            label="Lead Status"
            required
            className="sm:col-span-2"
            hint="Select Active when the client purchases the certificate — they will automatically appear in Clients and ISO Applications."
          >
            <select
              value={form.lead_status}
              onChange={(e) => {
                const nextStatus = e.target.value as 'Pending' | 'Active';
                setForm({
                  ...form,
                  lead_status: nextStatus,
                  stage: nextStatus === 'Active' ? 'Won' : form.stage === 'Won' ? 'Negotiation' : form.stage,
                });
              }}
              className={inputCls}
            >
              <option value="Pending">Pending — Inquiry / Follow-up in progress</option>
              <option value="Active">Active — Certificate purchased (auto-add to Clients &amp; ISO Applications)</option>
            </select>
          </FormField>
          <FormField label="Email">
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Phone">
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="ISO Standard">
            <select
              value={form.standard}
              onChange={(e) => {
                const nextStd = e.target.value;
                const autoPrice = form.source === 'Through partner' ? resolvePartnerPrice(form.partner_id, nextStd) : null;
                setForm({
                  ...form,
                  standard: nextStd,
                  estimated_value: !editing && autoPrice !== null ? String(autoPrice) : form.estimated_value,
                });
              }}
              className={inputCls}
            >
              {ISO_STANDARDS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </FormField>
          <FormField
            label={`Estimated Value (${currency})`}
            hint={
              form.source === 'Through partner' && form.partner_id && resolvePartnerPrice(form.partner_id, form.standard) !== null
                ? `Partner base price for ${form.standard}: ${formatCurrency(resolvePartnerPrice(form.partner_id, form.standard)!, currency)}`
                : undefined
            }
          >
            <input type="number" min="0" step="0.01" value={form.estimated_value} onChange={(e) => setForm({ ...form, estimated_value: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Country">
            <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Next Follow-up Date" hint="Automatically appears in Tasks & Follow-ups.">
            <input type="date" value={form.next_follow_up} onChange={(e) => setForm({ ...form, next_follow_up: e.target.value })} className={inputCls} />
          </FormField>
          {user?.role !== 'partner' && (
            <>
              <FormField label="Source" required>
                <select
                  value={form.source}
                  onChange={(e) => {
                    const next = e.target.value;
                    setForm({
                      ...form,
                      source: next,
                      partner_id: next === 'Through partner' ? form.partner_id : '',
                    });
                  }}
                  className={inputCls}
                >
                  {SOURCE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </FormField>
              {form.source === 'Through partner' && (
                <FormField label="Partner Name" required hint={lookups.partners.length === 0 ? 'Add a partner in Partners module first.' : undefined}>
                  <select
                    required
                    value={form.partner_id}
                    onChange={(e) => {
                      const nextPid = e.target.value;
                      const autoPrice = resolvePartnerPrice(nextPid, form.standard);
                      setForm({
                        ...form,
                        partner_id: nextPid,
                        estimated_value: !editing && autoPrice !== null ? String(autoPrice) : form.estimated_value,
                      });
                    }}
                    className={inputCls}
                  >
                    <option value="">Select partner…</option>
                    {lookups.partners.map((p) => (
                      <option key={p.id} value={p.id}>{p.company_name}</option>
                    ))}
                  </select>
                </FormField>
              )}
              <FormField label="Assigned To">
                <select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })} className={inputCls}>
                  <option value="">Unassigned</option>
                  {lookups.employees.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </FormField>
            </>
          )}
          <FormField label="Pipeline Stage">
            <select
              value={form.lead_status === 'Active' ? 'Won' : form.stage}
              disabled={form.lead_status === 'Active'}
              onChange={(e) => {
                const nextStage = e.target.value;
                setForm({
                  ...form,
                  stage: nextStage,
                  lead_status: nextStage === 'Won' ? 'Active' : form.lead_status,
                });
              }}
              className={inputCls}
            >
              {LEAD_STAGES.filter((s) => s !== 'All').map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </FormField>
          <FormField label="Notes" className="sm:col-span-2">
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
          </FormField>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>
              {editing
                ? 'Save Changes'
                : form.lead_status === 'Active'
                  ? 'Save & Activate Lead'
                  : 'Create Pending Lead'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ClientsPage({
  lookups,
  onLookupsChange,
  onToast,
}: {
  lookups: Lookups;
  onLookupsChange: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { user, hasRole } = useAuth();
  const [rows, setRows] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Client | null>(null);
  const [form, setForm] = useState({
    company_name: '',
    industry: '',
    contact_person: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    country: '',
    employee_count: '1',
    tax_id: '',
    source: 'Through inbound',
    partner_id: '',
    account_manager_id: '',
    status: 'Active',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (status !== 'All') qs.set('status', status);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ data: Client[] }>(`/api/clients?${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load clients.');
    } finally {
      setLoading(false);
    }
  }, [status, search, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    setForm({
      company_name: '',
      industry: '',
      contact_person: '',
      email: '',
      phone: '',
      address: '',
      city: '',
      country: '',
      employee_count: '10',
      tax_id: '',
      source: user?.role === 'partner' ? 'Through partner' : 'Through inbound',
      partner_id: user?.role === 'partner' && user.partner_id ? String(user.partner_id) : '',
      account_manager_id: '',
      status: 'Active',
      notes: '',
    });
    setModalOpen(true);
  }

  function openEdit(c: Client) {
    setEditing(c);
    setForm({
      company_name: c.company_name,
      industry: c.industry,
      contact_person: c.contact_person,
      email: c.email,
      phone: c.phone,
      address: c.address,
      city: c.city,
      country: c.country,
      employee_count: String(c.employee_count),
      tax_id: c.tax_id,
      source: normalizeSource(c.source, Boolean(c.partner_id)),
      partner_id: c.partner_id ? String(c.partner_id) : '',
      account_manager_id: c.account_manager_id ? String(c.account_manager_id) : '',
      status: c.status,
      notes: c.notes,
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        partner_id: form.source === 'Through partner' ? form.partner_id : '',
        employee_count: Number(form.employee_count) || 1,
      };
      if (editing) {
        await apiRequest(`/api/clients/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        onToast('success', 'Client updated.');
      } else {
        await apiRequest('/api/clients', { method: 'POST', body: JSON.stringify(payload) });
        onToast('success', 'Client created.');
      }
      setModalOpen(false);
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save client.');
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/clients/${id}`, { method: 'DELETE' });
      onToast('success', 'Client deleted.');
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Client Management"
        subtitle="Central directory of certified organizations, linked partner ownership, application history, and contacts."
        action={
          <>
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/reports/export/clients', 'star-erp-clients.csv').catch((e) =>
                  onToast('error', e.message)
                )
              }
              className={btnSecondaryCls}
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>
            {hasRole('admin', 'manager', 'employee', 'partner') && (
              <button type="button" onClick={openNew} className={btnPrimaryCls}>
                <Plus className="w-4 h-4" />
                <span>Add Client</span>
              </button>
            )}
          </>
        }
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SegmentedFilter options={['All', 'Active', 'Prospect', 'Inactive']} value={status} onChange={setStatus} />
        <SearchInput value={search} onChange={setSearch} placeholder="Search code, company, country…" />
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No clients found"
          description="Create your first client organization or convert a won lead from CRM & Leads."
          actionLabel={hasRole('admin', 'manager', 'employee', 'partner') ? 'Add First Client' : undefined}
          onAction={hasRole('admin', 'manager', 'employee', 'partner') ? openNew : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Code</th>
                  <th className="text-left font-medium px-4 py-2.5">Organization</th>
                  <th className="text-left font-medium px-4 py-2.5">Contact</th>
                  <th className="text-left font-medium px-4 py-2.5">Source</th>
                  <th className="text-right font-medium px-4 py-2.5">Apps / Certs</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">{c.client_code}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{c.company_name}</p>
                      <p className="text-xs text-slate-500">{c.industry || 'General'} · {c.country || '—'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-slate-800">{c.contact_person}</p>
                      <p className="text-xs text-slate-500">{c.email || c.phone || '—'}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {c.partner_name ? `Through partner · ${c.partner_name}` : c.source || 'Through inbound'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 whitespace-nowrap">
                      {c.applications_count ?? 0} / {c.certificates_count ?? 0}
                    </td>
                    <td className="px-4 py-3"><StatusText status={c.status} /></td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {hasRole('admin', 'manager', 'employee', 'partner') && (
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          aria-label="Edit client"
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {hasRole('admin', 'manager') && (
                        <button
                          type="button"
                          onClick={() => handleDelete(c.id)}
                          aria-label="Delete client"
                          className={btnDangerGhostCls}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={modalOpen} title={editing ? 'Edit Client' : 'New Client Organization'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Company Name" required>
            <input required value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Industry / Sector">
            <input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} placeholder="Manufacturing, Healthcare…" className={inputCls} />
          </FormField>
          <FormField label="Contact Person" required>
            <input required value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Email">
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Phone">
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Employee Count">
            <input type="number" min="1" value={form.employee_count} onChange={(e) => setForm({ ...form, employee_count: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="City">
            <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Country">
            <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Address" className="sm:col-span-2">
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Tax / Registration ID">
            <input value={form.tax_id} onChange={(e) => setForm({ ...form, tax_id: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Status">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputCls}>
              <option value="Active">Active</option>
              <option value="Prospect">Prospect</option>
              <option value="Inactive">Inactive</option>
            </select>
          </FormField>
          {user?.role !== 'partner' && (
            <>
              <FormField label="Source" required>
                <select
                  value={form.source}
                  onChange={(e) => {
                    const next = e.target.value;
                    setForm({
                      ...form,
                      source: next,
                      partner_id: next === 'Through partner' ? form.partner_id : '',
                    });
                  }}
                  className={inputCls}
                >
                  {SOURCE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </FormField>
              {form.source === 'Through partner' && (
                <FormField label="Partner Name" required hint={lookups.partners.length === 0 ? 'Add a partner in Partners module first.' : undefined}>
                  <select
                    required
                    value={form.partner_id}
                    onChange={(e) => setForm({ ...form, partner_id: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">Select partner…</option>
                    {lookups.partners.map((p) => (
                      <option key={p.id} value={p.id}>{p.company_name}</option>
                    ))}
                  </select>
                </FormField>
              )}
              <FormField label="Account Manager">
                <select value={form.account_manager_id} onChange={(e) => setForm({ ...form, account_manager_id: e.target.value })} className={inputCls}>
                  <option value="">Unassigned</option>
                  {lookups.employees.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </FormField>
            </>
          )}
          <FormField label="Notes" className="sm:col-span-2">
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
          </FormField>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>{editing ? 'Save Changes' : 'Create Client'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
