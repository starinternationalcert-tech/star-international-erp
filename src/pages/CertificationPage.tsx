import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { Plus, Pencil, Trash2, Download, IndianRupee } from 'lucide-react';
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
} from '../components/ui.tsx';
import type { Partner, PartnerPrice, CertificationBody, IsoApplication, Certificate, Lookups } from '../types/erp.ts';

// ============================================================================
// PARTNER MANAGEMENT
// ============================================================================

const DEFAULT_PARTNER_STANDARDS = ['ISO 9001:2015', 'ISO 14001:2015', 'ISO 45001:2018'];

function formatPriceRange(prices: PartnerPrice[] | undefined, currency: string): string {
  if (!prices || prices.length === 0) return 'Not configured';
  const vals = prices.map((p) => Number(p.base_price) || 0).filter((v) => v > 0);
  if (vals.length === 0) return `${prices.length} standard(s)`;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  if (min === max) return formatCurrency(min, currency);
  return `${formatCurrency(min, currency)} – ${formatCurrency(max, currency)}`;
}

export function PartnersPage({
  onLookupsChange,
  onToast,
}: {
  onLookupsChange: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { hasRole, currency } = useAuth();
  const [rows, setRows] = useState<Partner[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Partner | null>(null);
  const [pricingTarget, setPricingTarget] = useState<Partner | null>(null);
  const [pricingDraft, setPricingDraft] = useState<Array<{ standard: string; base_price: string; notes: string }>>([]);
  const [savingPricing, setSavingPricing] = useState(false);
  const [form, setForm] = useState({
    company_name: '',
    contact_person: '',
    email: '',
    phone: '',
    country: '',
    city: '',
    tier: 'Standard',
    status: 'Active',
    notes: '',
  });
  const [formPrices, setFormPrices] = useState<Array<{ standard: string; base_price: string; notes: string }>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await apiRequest<{ data: Partner[] }>(`/api/partners${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load partners.');
    } finally {
      setLoading(false);
    }
  }, [search, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    setForm({
      company_name: '',
      contact_person: '',
      email: '',
      phone: '',
      country: '',
      city: '',
      tier: 'Standard',
      status: 'Active',
      notes: '',
    });
    setFormPrices(
      DEFAULT_PARTNER_STANDARDS.map((s) => ({ standard: s, base_price: '', notes: '' }))
    );
    setModalOpen(true);
  }

  function openEdit(p: Partner) {
    setEditing(p);
    setForm({
      company_name: p.company_name,
      contact_person: p.contact_person,
      email: p.email,
      phone: p.phone,
      country: p.country,
      city: p.city,
      tier: p.tier,
      status: p.status,
      notes: p.notes,
    });
    const existingPrices = (p.standard_prices || []).map((sp) => ({
      standard: sp.standard,
      base_price: String(sp.base_price),
      notes: sp.notes || '',
    }));
    setFormPrices(
      existingPrices.length > 0
        ? existingPrices
        : DEFAULT_PARTNER_STANDARDS.map((s) => ({ standard: s, base_price: '', notes: '' }))
    );
    setModalOpen(true);
  }

  function openPricingModal(p: Partner) {
    setPricingTarget(p);
    const existingPrices = (p.standard_prices || []).map((sp) => ({
      standard: sp.standard,
      base_price: String(sp.base_price),
      notes: sp.notes || '',
    }));
    setPricingDraft(
      existingPrices.length > 0
        ? existingPrices
        : DEFAULT_PARTNER_STANDARDS.map((s) => ({ standard: s, base_price: '', notes: '' }))
    );
  }

  function updatePriceRow(
    setter: typeof setFormPrices,
    idx: number,
    patch: Partial<{ standard: string; base_price: string; notes: string }>
  ) {
    setter((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function addPriceRow(setter: typeof setFormPrices, current: Array<{ standard: string; base_price: string; notes: string }>) {
    const used = new Set(current.map((r) => r.standard));
    const nextStd = ISO_STANDARDS.find((s) => !used.has(s)) || ISO_STANDARDS[0];
    setter([...current, { standard: nextStd, base_price: '', notes: '' }]);
  }

  function serializePrices(list: Array<{ standard: string; base_price: string; notes: string }>) {
    return list
      .filter((r) => r.standard && r.base_price !== '' && Number(r.base_price) >= 0)
      .map((r) => ({
        standard: r.standard,
        base_price: Number(r.base_price) || 0,
        notes: r.notes.trim(),
      }));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        commission_rate: 0,
        standard_prices: serializePrices(formPrices),
      };
      if (editing) {
        await apiRequest(`/api/partners/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        onToast('success', 'Partner and standard base pricing updated.');
      } else {
        await apiRequest('/api/partners', { method: 'POST', body: JSON.stringify(payload) });
        onToast('success', 'Partner onboarded with custom standard base pricing.');
      }
      setModalOpen(false);
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save partner.');
    }
  }

  async function handleSavePricingOnly(e: FormEvent) {
    e.preventDefault();
    if (!pricingTarget) return;
    setSavingPricing(true);
    try {
      await apiRequest(`/api/partners/${pricingTarget.id}/pricing`, {
        method: 'PUT',
        body: JSON.stringify({ standard_prices: serializePrices(pricingDraft) }),
      });
      onToast('success', `Saved standard base pricing for ${pricingTarget.company_name}.`);
      setPricingTarget(null);
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save pricing.');
    } finally {
      setSavingPricing(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/partners/${id}`, { method: 'DELETE' });
      onToast('success', 'Partner removed.');
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  const canEdit = hasRole('admin', 'manager');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Partner Management"
        subtitle="Onboard channel partners with unique per-ISO-standard base pricing and isolated portal access."
        action={
          canEdit ? (
            <button type="button" onClick={openNew} className={btnPrimaryCls}>
              <Plus className="w-4 h-4" />
              <span>Add Partner</span>
            </button>
          ) : undefined
        }
      />
      <div className="flex justify-end">
        <SearchInput value={search} onChange={setSearch} placeholder="Search partners…" />
      </div>

      {loading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No partners registered"
          description="Onboard partner consultancies and assign their custom base pricing for each ISO standard."
          actionLabel={canEdit ? 'Add First Partner' : undefined}
          onAction={canEdit ? openNew : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Code</th>
                  <th className="text-left font-medium px-4 py-2.5">Partner</th>
                  <th className="text-left font-medium px-4 py-2.5">Contact</th>
                  <th className="text-left font-medium px-4 py-2.5">Tier</th>
                  <th className="text-left font-medium px-4 py-2.5">Standard Base Pricing</th>
                  <th className="text-right font-medium px-4 py-2.5">Clients / Certs</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">{p.partner_code}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{p.company_name}</p>
                      <p className="text-xs text-slate-500">{p.city ? `${p.city}, ` : ''}{p.country || '—'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-slate-800">{p.contact_person}</p>
                      <p className="text-xs text-slate-500">{p.email}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{p.tier}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      <p className="font-mono text-slate-900">{formatPriceRange(p.standard_prices, currency)}</p>
                      <p className="text-slate-500">
                        {p.pricing_count || 0} standard{(p.pricing_count || 0) === 1 ? '' : 's'} set
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 whitespace-nowrap">
                      {p.clients_count ?? 0} / {p.certificates_count ?? 0}
                    </td>
                    <td className="px-4 py-3"><StatusText status={p.status} /></td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openPricingModal(p)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                        >
                          <IndianRupee className="w-3.5 h-3.5" />
                          <span>Pricing</span>
                        </button>
                        {canEdit && (
                          <button type="button" onClick={() => openEdit(p)} aria-label="Edit partner" className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {hasRole('admin') && (
                          <button type="button" onClick={() => handleDelete(p.id)} aria-label="Delete partner" className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Partner Onboarding / Edit Modal with Per-Standard Base Pricing */}
      <Modal
        open={modalOpen}
        title={editing ? 'Edit Partner & Standard Pricing' : 'Onboard New Partner'}
        subtitle="Set a custom base price for each ISO standard specific to this partner."
        size="xl"
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Company Name" required>
              <input required value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Contact Person" required>
              <input required value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Email" required>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Phone">
              <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="City">
              <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Country">
              <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Partner Tier">
              <select value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value })} className={inputCls}>
                <option value="Standard">Standard</option>
                <option value="Silver">Silver</option>
                <option value="Gold">Gold</option>
                <option value="Strategic">Strategic</option>
              </select>
            </FormField>
            <FormField label="Status">
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputCls}>
                <option value="Active">Active</option>
                <option value="Pending">Pending</option>
                <option value="Suspended">Suspended</option>
              </select>
            </FormField>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-800">Standard Base Pricing ({currency})</p>
                <p className="text-[11px] text-slate-500">These rates auto-fill when creating ISO applications for this partner’s clients.</p>
              </div>
              <button
                type="button"
                onClick={() => addPriceRow(setFormPrices, formPrices)}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap cursor-pointer"
              >
                + Add Standard
              </button>
            </div>
            <div className="p-3 space-y-2">
              {formPrices.length === 0 ? (
                <p className="text-xs text-slate-500 py-2 text-center">No standards added. Click "+ Add Standard" to configure partner pricing.</p>
              ) : (
                formPrices.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={row.standard}
                      onChange={(e) => updatePriceRow(setFormPrices, idx, { standard: e.target.value })}
                      className={`${inputCls} col-span-5`}
                    >
                      {ISO_STANDARDS.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={`Base price (${currency})`}
                      value={row.base_price}
                      onChange={(e) => updatePriceRow(setFormPrices, idx, { base_price: e.target.value })}
                      className={`${inputCls} col-span-3 font-mono text-right`}
                    />
                    <input
                      placeholder="Optional note (e.g. Initial)"
                      value={row.notes}
                      onChange={(e) => updatePriceRow(setFormPrices, idx, { notes: e.target.value })}
                      className={`${inputCls} col-span-3`}
                    />
                    <button
                      type="button"
                      onClick={() => setFormPrices(formPrices.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-slate-400 hover:text-red-600 cursor-pointer"
                      aria-label="Remove standard price"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <FormField label="Notes">
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
          </FormField>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>{editing ? 'Save Changes' : 'Onboard Partner'}</button>
          </div>
        </form>
      </Modal>

      {/* Dedicated Standard Base Pricing Modal */}
      <Modal
        open={Boolean(pricingTarget)}
        title={`Standard Base Pricing · ${pricingTarget?.company_name || ''}`}
        subtitle={
          canEdit
            ? `Custom base pricing per ISO standard in ${currency} for this partner.`
            : `Assigned base pricing schedule per ISO standard in ${currency}.`
        }
        size="lg"
        onClose={() => setPricingTarget(null)}
      >
        {canEdit ? (
          <form onSubmit={handleSavePricingOnly} className="space-y-4">
            <div className="flex justify-between items-center">
              <span className="text-xs text-slate-500">Leave a price blank to omit that standard.</span>
              <button
                type="button"
                onClick={() => addPriceRow(setPricingDraft, pricingDraft)}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                + Add Standard
              </button>
            </div>
            <div className="space-y-2">
              {pricingDraft.map((row, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    value={row.standard}
                    onChange={(e) => updatePriceRow(setPricingDraft, idx, { standard: e.target.value })}
                    className={`${inputCls} col-span-5`}
                  >
                    {ISO_STANDARDS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={`Base price (${currency})`}
                    value={row.base_price}
                    onChange={(e) => updatePriceRow(setPricingDraft, idx, { base_price: e.target.value })}
                    className={`${inputCls} col-span-3 font-mono text-right`}
                  />
                  <input
                    placeholder="Notes"
                    value={row.notes}
                    onChange={(e) => updatePriceRow(setPricingDraft, idx, { notes: e.target.value })}
                    className={`${inputCls} col-span-3`}
                  />
                  <button
                    type="button"
                    onClick={() => setPricingDraft(pricingDraft.filter((_, i) => i !== idx))}
                    className="col-span-1 flex justify-center text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label="Remove row"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPricingTarget(null)} className={btnSecondaryCls}>Cancel</button>
              <button type="submit" disabled={savingPricing} className={btnPrimaryCls}>
                {savingPricing ? 'Saving…' : 'Save Pricing'}
              </button>
            </div>
          </form>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {(pricingTarget?.standard_prices || []).length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500 text-center">No standard base pricing configured yet.</p>
            ) : (
              pricingTarget?.standard_prices?.map((sp) => (
                <div key={sp.standard} className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">{sp.standard}</p>
                    {sp.notes && <p className="text-xs text-slate-500">{sp.notes}</p>}
                  </div>
                  <span className="font-mono text-sm font-medium text-slate-900">
                    {formatCurrency(sp.base_price, currency)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// CERTIFICATION BODIES
// ============================================================================

export function CertificationBodiesPage({
  onLookupsChange,
  onToast,
}: {
  onLookupsChange: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { currency, hasRole } = useAuth();
  const [rows, setRows] = useState<CertificationBody[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CertificationBody | null>(null);
  const [form, setForm] = useState({
    name: '',
    accreditation: '',
    country: '',
    contact_person: '',
    email: '',
    phone: '',
    website: '',
    standards_supported: 'ISO 9001:2015, ISO 14001:2015, ISO 45001:2018',
    base_fee: '0',
    turnaround_days: '14',
    status: 'Active',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ data: CertificationBody[] }>('/api/certification-bodies');
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load certification bodies.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    setForm({
      name: '',
      accreditation: '',
      country: '',
      contact_person: '',
      email: '',
      phone: '',
      website: '',
      standards_supported: 'ISO 9001:2015, ISO 14001:2015, ISO 45001:2018',
      base_fee: '0',
      turnaround_days: '14',
      status: 'Active',
      notes: '',
    });
    setModalOpen(true);
  }

  function openEdit(cb: CertificationBody) {
    setEditing(cb);
    setForm({
      name: cb.name,
      accreditation: cb.accreditation,
      country: cb.country,
      contact_person: cb.contact_person,
      email: cb.email,
      phone: cb.phone,
      website: cb.website,
      standards_supported: cb.standards_supported,
      base_fee: String(cb.base_fee),
      turnaround_days: String(cb.turnaround_days),
      status: cb.status,
      notes: cb.notes,
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        base_fee: Number(form.base_fee) || 0,
        turnaround_days: Number(form.turnaround_days) || 14,
      };
      if (editing) {
        await apiRequest(`/api/certification-bodies/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        onToast('success', 'Certification body updated.');
      } else {
        await apiRequest('/api/certification-bodies', { method: 'POST', body: JSON.stringify(payload) });
        onToast('success', 'Certification body added.');
      }
      setModalOpen(false);
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Certification Bodies"
        subtitle="Directory of accredited CBs, supported ISO standards, baseline fees, and turnaround commitments."
        action={
          hasRole('admin', 'manager') ? (
            <button type="button" onClick={openNew} className={btnPrimaryCls}>
              <Plus className="w-4 h-4" />
              <span>Add Body</span>
            </button>
          ) : undefined
        }
      />
      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No certification bodies yet"
          description="Add your partnering accreditation and certification bodies to assign ISO applications."
          actionLabel={hasRole('admin', 'manager') ? 'Add Certification Body' : undefined}
          onAction={hasRole('admin', 'manager') ? openNew : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Code</th>
                  <th className="text-left font-medium px-4 py-2.5">Name / Accreditation</th>
                  <th className="text-left font-medium px-4 py-2.5">Standards</th>
                  <th className="text-right font-medium px-4 py-2.5">Base Fee</th>
                  <th className="text-right font-medium px-4 py-2.5">TAT</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((cb) => (
                  <tr key={cb.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{cb.code}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{cb.name}</p>
                      <p className="text-xs text-slate-500">{cb.accreditation || '—'} · {cb.country || '—'}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-[240px] truncate">{cb.standards_supported}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-900">
                      {formatCurrency(cb.base_fee, currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-600">{cb.turnaround_days}d</td>
                    <td className="px-4 py-3"><StatusText status={cb.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {hasRole('admin', 'manager') && (
                        <button type="button" onClick={() => openEdit(cb)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer">
                          <Pencil className="w-3.5 h-3.5" />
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

      <Modal open={modalOpen} title={editing ? 'Edit Certification Body' : 'New Certification Body'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Body Name" required>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Accreditation (e.g. UKAS, IAS, IAF)">
            <input value={form.accreditation} onChange={(e) => setForm({ ...form, accreditation: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Country">
            <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Contact Person">
            <input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Email">
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Phone">
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label={`Base Fee (${currency})`}>
            <input type="number" min="0" step="0.01" value={form.base_fee} onChange={(e) => setForm({ ...form, base_fee: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Turnaround (Days)">
            <input type="number" min="1" value={form.turnaround_days} onChange={(e) => setForm({ ...form, turnaround_days: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Supported Standards" className="sm:col-span-2">
            <input value={form.standards_supported} onChange={(e) => setForm({ ...form, standards_supported: e.target.value })} className={inputCls} />
          </FormField>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>{editing ? 'Save Changes' : 'Add Body'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ============================================================================
// ISO APPLICATIONS
// ============================================================================

export function ApplicationsPage({
  lookups,
  onLookupsChange,
  onToast,
}: {
  lookups: Lookups;
  onLookupsChange: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { currency, hasRole } = useAuth();
  const [rows, setRows] = useState<IsoApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<IsoApplication | null>(null);
  const [form, setForm] = useState({
    client_id: '',
    cb_id: '',
    standard: 'ISO 9001:2015',
    scope: '',
    stage: 'Certificate Issued',
    fee_amount: '0',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ data: IsoApplication[] }>(`/api/applications?${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load applications.');
    } finally {
      setLoading(false);
    }
  }, [search, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function resolvePartnerBasePrice(clientIdStr: string, standard: string): number | null {
    const client = lookups.clients.find((c) => String(c.id) === clientIdStr);
    if (!client?.partner_id) return null;
    const match = (lookups.partnerPricing || []).find(
      (pp) => pp.partner_id === client.partner_id && pp.standard === standard
    );
    return match ? Number(match.base_price) : null;
  }

  function openNew() {
    setEditing(null);
    const defaultClientId = lookups.clients[0] ? String(lookups.clients[0].id) : '';
    const defaultStd = 'ISO 9001:2015';
    const basePrice = resolvePartnerBasePrice(defaultClientId, defaultStd);
    setForm({
      client_id: defaultClientId,
      cb_id: '',
      standard: defaultStd,
      scope: '',
      stage: 'Certificate Issued',
      fee_amount: basePrice !== null ? String(basePrice) : '0',
    });
    setModalOpen(true);
  }

  function openEdit(a: IsoApplication) {
    setEditing(a);
    setForm({
      client_id: String(a.client_id),
      cb_id: a.cb_id ? String(a.cb_id) : '',
      standard: a.standard,
      scope: a.scope,
      stage: 'Certificate Issued',
      fee_amount: String(a.fee_amount),
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        stage: 'Certificate Issued',
        scope: form.scope.trim() || `${form.standard} Certification`,
        fee_amount: Number(form.fee_amount) || 0,
      };
      if (editing) {
        await apiRequest(`/api/applications/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        onToast('success', 'Application updated.');
      } else {
        await apiRequest('/api/applications', { method: 'POST', body: JSON.stringify(payload) });
        onToast('success', 'ISO application recorded as Certificate Issued.');
      }
      setModalOpen(false);
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/applications/${id}`, { method: 'DELETE' });
      onToast('success', 'Application deleted.');
      onLookupsChange();
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="ISO Applications"
        subtitle="Certificate Issued records created directly or automatically when a lead is marked Active."
        action={
          <>
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/reports/export/applications', 'star-erp-applications.csv').catch((e) =>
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
              <span>New Application</span>
            </button>
          </>
        }
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <span className="text-xs font-medium text-emerald-700">
          Status: Certificate Issued ({rows.length})
        </span>
        <SearchInput value={search} onChange={setSearch} placeholder="Search app no., client, standard…" />
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No issued certificates yet"
          description="Mark a lead as Active in CRM & Leads or add an ISO application here."
          actionLabel="New ISO Application"
          onAction={openNew}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">App No.</th>
                  <th className="text-left font-medium px-4 py-2.5">Client</th>
                  <th className="text-left font-medium px-4 py-2.5">ISO Standard</th>
                  <th className="text-left font-medium px-4 py-2.5">Certification Body</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Fee</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">{a.application_no}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{a.client_name}</p>
                      {a.scope && <p className="text-xs text-slate-500 truncate max-w-[260px]">{a.scope}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-slate-900 whitespace-nowrap">{a.standard}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{a.cb_name || 'Unassigned'}</td>
                    <td className="px-4 py-3"><StatusText status="Certificate Issued" /></td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-900 whitespace-nowrap">
                      {formatCurrency(a.fee_amount, currency)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => openEdit(a)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {hasRole('admin', 'manager') && (
                        <button type="button" onClick={() => handleDelete(a.id)} className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer">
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

      <Modal open={modalOpen} title={editing ? 'Update ISO Application' : 'New ISO Application'} onClose={() => setModalOpen(false)}>
        {lookups.clients.length === 0 ? (
          <p className="text-sm text-slate-600">Create at least one Client organization before adding an ISO application.</p>
        ) : (
          <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Client" required>
              <select
                required
                disabled={Boolean(editing)}
                value={form.client_id}
                onChange={(e) => {
                  const nextClientId = e.target.value;
                  const basePrice = resolvePartnerBasePrice(nextClientId, form.standard);
                  setForm({
                    ...form,
                    client_id: nextClientId,
                    fee_amount: basePrice !== null ? String(basePrice) : form.fee_amount,
                  });
                }}
                className={inputCls}
              >
                <option value="">Select client…</option>
                {lookups.clients.map((c) => <option key={c.id} value={c.id}>{c.company_name} ({c.client_code})</option>)}
              </select>
            </FormField>
            <FormField label="ISO Standard" required>
              <select
                value={form.standard}
                onChange={(e) => {
                  const nextStd = e.target.value;
                  const basePrice = resolvePartnerBasePrice(form.client_id, nextStd);
                  setForm({
                    ...form,
                    standard: nextStd,
                    fee_amount: basePrice !== null ? String(basePrice) : form.fee_amount,
                  });
                }}
                className={inputCls}
              >
                {ISO_STANDARDS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </FormField>
            <FormField label="Certification Body">
              <select value={form.cb_id} onChange={(e) => setForm({ ...form, cb_id: e.target.value })} className={inputCls}>
                <option value="">Unassigned</option>
                {lookups.certificationBodies.map((cb) => <option key={cb.id} value={cb.id}>{cb.name}</option>)}
              </select>
            </FormField>
            <FormField
              label={`Fee Amount (${currency})`}
              hint={(() => {
                const basePrice = resolvePartnerBasePrice(form.client_id, form.standard);
                return basePrice !== null ? `Partner base price for ${form.standard}: ${formatCurrency(basePrice, currency)}` : undefined;
              })()}
            >
              <input type="number" min="0" step="0.01" value={form.fee_amount} onChange={(e) => setForm({ ...form, fee_amount: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Status" className="sm:col-span-2">
              <select value="Certificate Issued" disabled className={`${inputCls} bg-emerald-50/70 text-emerald-800 border-emerald-200 font-medium`}>
                <option value="Certificate Issued">Certificate Issued</option>
              </select>
            </FormField>
            <FormField label="Certification Scope" className="sm:col-span-2" hint="Leave blank to default to the selected ISO standard.">
              <textarea rows={2} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} placeholder="Design, manufacture, and supply of…" className={inputCls} />
            </FormField>
            <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
              <button type="submit" className={btnPrimaryCls}>{editing ? 'Save Changes' : 'Save Certificate Issued'}</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// CERTIFICATES
// ============================================================================

export function CertificatesPage({
  lookups,
  onToast,
}: {
  lookups: Lookups;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { hasRole } = useAuth();
  const [rows, setRows] = useState<Certificate[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Certificate | null>(null);
  const [form, setForm] = useState({
    certificate_no: '',
    client_id: '',
    application_id: '',
    cb_id: '',
    standard: 'ISO 9001:2015',
    scope: '',
    issue_date: new Date().toISOString().slice(0, 10),
    surveillance_1_date: '',
    surveillance_2_date: '',
    expiry_date: new Date(Date.now() + 3 * 365 * 86400000).toISOString().slice(0, 10),
    status: 'Valid',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (status !== 'All') qs.set('status', status);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ data: Certificate[] }>(`/api/certificates?${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load certificates.');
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
      certificate_no: '',
      client_id: lookups.clients[0] ? String(lookups.clients[0].id) : '',
      application_id: '',
      cb_id: '',
      standard: 'ISO 9001:2015',
      scope: '',
      issue_date: new Date().toISOString().slice(0, 10),
      surveillance_1_date: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
      surveillance_2_date: new Date(Date.now() + 2 * 365 * 86400000).toISOString().slice(0, 10),
      expiry_date: new Date(Date.now() + 3 * 365 * 86400000).toISOString().slice(0, 10),
      status: 'Valid',
      notes: '',
    });
    setModalOpen(true);
  }

  function openEdit(c: Certificate) {
    setEditing(c);
    setForm({
      certificate_no: c.certificate_no,
      client_id: String(c.client_id),
      application_id: c.application_id ? String(c.application_id) : '',
      cb_id: c.cb_id ? String(c.cb_id) : '',
      standard: c.standard,
      scope: c.scope,
      issue_date: c.issue_date,
      surveillance_1_date: c.surveillance_1_date || '',
      surveillance_2_date: c.surveillance_2_date || '',
      expiry_date: c.expiry_date,
      status: c.status,
      notes: c.notes,
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      if (editing) {
        await apiRequest(`/api/certificates/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
        onToast('success', 'Certificate updated.');
      } else {
        await apiRequest('/api/certificates', { method: 'POST', body: JSON.stringify(form) });
        onToast('success', 'Certificate issued.');
      }
      setModalOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Certificates Register"
        subtitle="Track issued ISO certificates, 1st & 2nd surveillance audit dates, and recertification deadlines."
        action={
          <>
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/reports/export/certificates', 'star-erp-certificates.csv').catch((e) =>
                  onToast('error', e.message)
                )
              }
              className={btnSecondaryCls}
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>
            {hasRole('admin', 'manager') && (
              <button type="button" onClick={openNew} className={btnPrimaryCls}>
                <Plus className="w-4 h-4" />
                <span>Issue Certificate</span>
              </button>
            )}
          </>
        }
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SegmentedFilter options={['All', 'Valid', 'Expiring Soon', 'Suspended', 'Expired', 'Withdrawn']} value={status} onChange={setStatus} />
        <SearchInput value={search} onChange={setSearch} placeholder="Search cert no., client, standard…" />
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No certificates issued"
          description="Register issued ISO certificates to automate surveillance and renewal tracking."
          actionLabel={hasRole('admin', 'manager') ? 'Issue First Certificate' : undefined}
          onAction={hasRole('admin', 'manager') ? openNew : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Certificate No.</th>
                  <th className="text-left font-medium px-4 py-2.5">Client</th>
                  <th className="text-left font-medium px-4 py-2.5">Standard</th>
                  <th className="text-left font-medium px-4 py-2.5">Issue Date</th>
                  <th className="text-left font-medium px-4 py-2.5">Expiry Date</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">{c.certificate_no}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{c.client_name}</p>
                      <p className="text-xs text-slate-500 truncate max-w-[240px]">{c.scope}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{c.standard}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">{formatDate(c.issue_date)}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">{formatDate(c.expiry_date)}</td>
                    <td className="px-4 py-3"><StatusText status={c.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {hasRole('admin', 'manager') && (
                        <button type="button" onClick={() => openEdit(c)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer">
                          <Pencil className="w-3.5 h-3.5" />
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

      <Modal open={modalOpen} title={editing ? 'Update Certificate' : 'Issue ISO Certificate'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {!editing && (
            <FormField label="Client" required>
              <select required value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} className={inputCls}>
                <option value="">Select client…</option>
                {lookups.clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </select>
            </FormField>
          )}
          <FormField label="Certificate No. (blank to auto-generate)">
            <input disabled={Boolean(editing)} value={form.certificate_no} onChange={(e) => setForm({ ...form, certificate_no: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="ISO Standard" required>
            <select value={form.standard} onChange={(e) => setForm({ ...form, standard: e.target.value })} className={inputCls}>
              {ISO_STANDARDS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </FormField>
          <FormField label="Status">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputCls}>
              {['Valid', 'Expiring Soon', 'Suspended', 'Expired', 'Withdrawn'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </FormField>
          <FormField label="Issue Date" required>
            <input type="date" required value={form.issue_date} onChange={(e) => setForm({ ...form, issue_date: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Expiry Date" required>
            <input type="date" required value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Surveillance 1 Date">
            <input type="date" value={form.surveillance_1_date} onChange={(e) => setForm({ ...form, surveillance_1_date: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Surveillance 2 Date">
            <input type="date" value={form.surveillance_2_date} onChange={(e) => setForm({ ...form, surveillance_2_date: e.target.value })} className={inputCls} />
          </FormField>
          {!editing && (
            <>
              <FormField label="Linked Application">
                <select value={form.application_id} onChange={(e) => setForm({ ...form, application_id: e.target.value })} className={inputCls}>
                  <option value="">None</option>
                  {lookups.applications.map((a) => <option key={a.id} value={a.id}>{a.application_no} · {a.client_name}</option>)}
                </select>
              </FormField>
              <FormField label="Certification Body">
                <select value={form.cb_id} onChange={(e) => setForm({ ...form, cb_id: e.target.value })} className={inputCls}>
                  <option value="">None</option>
                  {lookups.certificationBodies.map((cb) => <option key={cb.id} value={cb.id}>{cb.name}</option>)}
                </select>
              </FormField>
            </>
          )}
          <FormField label="Scope" required className="sm:col-span-2">
            <textarea required rows={2} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} className={inputCls} />
          </FormField>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>{editing ? 'Save Changes' : 'Issue Certificate'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
