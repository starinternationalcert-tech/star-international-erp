import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { Plus, Trash2, ArrowRightLeft, CreditCard, Download } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile, formatCurrency, formatDate } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  PageHeader,
  SegmentedFilter,
  StatusText,
  Modal,
  FormField,
  EmptyState,
  TableSkeleton,
  StatMetric,
  inputCls,
  btnPrimaryCls,
  btnSecondaryCls,
} from '../components/ui.tsx';
import type { Quotation, QuotationItem, Invoice, Lookups } from '../types/erp.ts';

// ============================================================================
// QUOTATIONS
// ============================================================================

export function QuotationsPage({
  lookups,
  onToast,
}: {
  lookups: Lookups;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { currency, hasRole } = useAuth();
  const [rows, setRows] = useState<Quotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [applicationId, setApplicationId] = useState('');
  const [validUntil, setValidUntil] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  );
  const [taxRate, setTaxRate] = useState('0');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<QuotationItem[]>([
    { description: 'ISO Certification Audit & Registration Fee', quantity: 1, unit_price: 0 },
  ]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = status !== 'All' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await apiRequest<{ data: Quotation[] }>(`/api/quotations${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load quotations.');
    } finally {
      setLoading(false);
    }
  }, [status, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setClientId(lookups.clients[0] ? String(lookups.clients[0].id) : '');
    setApplicationId('');
    setValidUntil(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    setTaxRate('0');
    setDiscountAmount('0');
    setNotes('');
    setItems([{ description: 'ISO Certification Audit & Registration Fee', quantity: 1, unit_price: 0 }]);
    setModalOpen(true);
  }

  function updateItem(idx: number, patch: Partial<QuotationItem>) {
    setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  }

  const subtotal = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0), 0);
  const taxable = Math.max(0, subtotal - (Number(discountAmount) || 0));
  const taxAmt = (taxable * (Number(taxRate) || 0)) / 100;
  const grandTotal = taxable + taxAmt;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/quotations', {
        method: 'POST',
        body: JSON.stringify({
          client_id: Number(clientId),
          application_id: applicationId ? Number(applicationId) : null,
          valid_until: validUntil,
          currency,
          tax_rate: Number(taxRate) || 0,
          discount_amount: Number(discountAmount) || 0,
          notes,
          status: 'Sent',
          items: items.map((i) => ({
            description: i.description,
            quantity: Number(i.quantity) || 1,
            unit_price: Number(i.unit_price) || 0,
          })),
        }),
      });
      onToast('success', 'Quotation created.');
      setModalOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  }

  async function handleConvert(q: Quotation) {
    try {
      const res = await apiRequest<{ invoice_no: string }>(`/api/quotations/${q.id}/convert`, { method: 'POST' });
      onToast('success', `Converted to invoice ${res.invoice_no}.`);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Conversion failed.');
    }
  }

  async function handleStatus(id: number, nextStatus: string) {
    try {
      await apiRequest(`/api/quotations/${id}`, { method: 'PUT', body: JSON.stringify({ status: nextStatus }) });
      onToast('success', `Quotation marked ${nextStatus}.`);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quotations"
        subtitle="Build itemized certification proposals with taxes and discounts, then convert approved quotes into invoices."
        action={
          hasRole('admin', 'manager', 'accountant', 'partner') ? (
            <button type="button" onClick={openNew} className={btnPrimaryCls}>
              <Plus className="w-4 h-4" />
              <span>New Quotation</span>
            </button>
          ) : undefined
        }
      />

      <SegmentedFilter options={['All', 'Draft', 'Sent', 'Approved', 'Converted', 'Rejected']} value={status} onChange={setStatus} />

      {loading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No quotations found"
          description="Generate your first certification proposal linked to a client organization."
          actionLabel={hasRole('admin', 'manager', 'accountant', 'partner') ? 'Create Quotation' : undefined}
          onAction={hasRole('admin', 'manager', 'accountant', 'partner') ? openNew : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Quote No.</th>
                  <th className="text-left font-medium px-4 py-2.5">Client</th>
                  <th className="text-left font-medium px-4 py-2.5">Issue / Valid Until</th>
                  <th className="text-right font-medium px-4 py-2.5">Total</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">{q.quote_no}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{q.client_name}</p>
                      <p className="text-xs text-slate-500">{q.items?.length || 0} line item(s)</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {formatDate(q.issue_date)} → {formatDate(q.valid_until)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs font-medium text-slate-900 whitespace-nowrap">
                      {formatCurrency(q.total_amount, q.currency)}
                    </td>
                    <td className="px-4 py-3"><StatusText status={q.status} /></td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {hasRole('admin', 'manager', 'accountant') && q.status !== 'Converted' && (
                        <div className="inline-flex items-center gap-1">
                          {q.status !== 'Approved' && (
                            <button
                              type="button"
                              onClick={() => handleStatus(q.id, 'Approved')}
                              className="px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                            >
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleConvert(q)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>To Invoice</span>
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={modalOpen} title="Create Quotation" size="xl" onClose={() => setModalOpen(false)}>
        {lookups.clients.length === 0 ? (
          <p className="text-sm text-slate-600">Create a client record first before issuing quotations.</p>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FormField label="Client" required>
                <select required value={clientId} onChange={(e) => setClientId(e.target.value)} className={inputCls}>
                  <option value="">Select client…</option>
                  {lookups.clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                </select>
              </FormField>
              <FormField label="Linked Application">
                <select
                  value={applicationId}
                  onChange={(e) => {
                    const nextAppId = e.target.value;
                    setApplicationId(nextAppId);
                    const app = lookups.applications.find((a) => String(a.id) === nextAppId);
                    if (app) {
                      const client = lookups.clients.find((c) => c.id === app.client_id);
                      const partnerPrice = client?.partner_id
                        ? (lookups.partnerPricing || []).find(
                            (pp) => pp.partner_id === client.partner_id && pp.standard === app.standard
                          )
                        : undefined;
                      setClientId(String(app.client_id));
                      setItems((prev) =>
                        prev.map((item, idx) =>
                          idx === 0
                            ? {
                                ...item,
                                description: `${app.standard} Certification Audit & Registration Fee`,
                                unit_price: partnerPrice ? Number(partnerPrice.base_price) : item.unit_price,
                              }
                            : item
                        )
                      );
                    }
                  }}
                  className={inputCls}
                >
                  <option value="">Optional</option>
                  {lookups.applications.map((a) => <option key={a.id} value={a.id}>{a.application_no} · {a.standard}</option>)}
                </select>
              </FormField>
              <FormField label="Valid Until" required>
                <input type="date" required value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={inputCls} />
              </FormField>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">Line Items</span>
                <button
                  type="button"
                  onClick={() => setItems([...items, { description: '', quantity: 1, unit_price: 0 }])}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  + Add Row
                </button>
              </div>
              <div className="divide-y divide-slate-100 p-3 space-y-2">
                {items.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center pt-2 first:pt-0">
                    <input
                      required
                      placeholder="Service description"
                      value={item.description}
                      onChange={(e) => updateItem(idx, { description: e.target.value })}
                      className={`${inputCls} col-span-6`}
                    />
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={item.quantity}
                      onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })}
                      className={`${inputCls} col-span-2 font-mono text-right`}
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.unit_price}
                      onChange={(e) => updateItem(idx, { unit_price: Number(e.target.value) })}
                      className={`${inputCls} col-span-3 font-mono text-right`}
                    />
                    <button
                      type="button"
                      disabled={items.length === 1}
                      onClick={() => setItems(items.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      aria-label="Remove line"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Tax Rate (%)">
                  <input type="number" min="0" max="100" step="0.1" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} className={inputCls} />
                </FormField>
                <FormField label={`Discount (${currency})`}>
                  <input type="number" min="0" step="0.01" value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} className={inputCls} />
                </FormField>
              </div>
              <div className="text-right text-sm space-y-1">
                <p className="text-xs text-slate-500">Subtotal: <span className="font-mono text-slate-800">{formatCurrency(subtotal, currency)}</span></p>
                <p className="text-xs text-slate-500">Tax: <span className="font-mono text-slate-800">{formatCurrency(taxAmt, currency)}</span></p>
                <p className="text-base font-semibold text-slate-900">Total: <span className="font-mono">{formatCurrency(grandTotal, currency)}</span></p>
              </div>
            </div>

            <FormField label="Notes / Payment Terms">
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
            </FormField>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
              <button type="submit" className={btnPrimaryCls}>Save Quotation</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// ACCOUNTS & FINANCE (INVOICES + PAYMENTS)
// ============================================================================

export function FinancePage({
  lookups,
  onToast,
}: {
  lookups: Lookups;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { currency, hasRole } = useAuth();
  const [rows, setRows] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('All');
  const [invModalOpen, setInvModalOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [invForm, setInvForm] = useState({
    client_id: '',
    application_id: '',
    subtotal: '',
    tax_rate: '0',
    due_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    notes: '',
  });
  const [payForm, setPayForm] = useState({
    amount: '',
    payment_date: new Date().toISOString().slice(0, 10),
    method: 'Bank Transfer',
    reference_no: '',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = status !== 'All' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await apiRequest<{ data: Invoice[] }>(`/api/invoices${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }, [status, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  const totals = rows.reduce(
    (acc, r) => {
      if (r.status !== 'Void' && r.status !== 'Draft') {
        acc.billed += r.total_amount;
        acc.collected += r.paid_amount;
        acc.balance += Math.max(0, r.total_amount - r.paid_amount);
      }
      return acc;
    },
    { billed: 0, collected: 0, balance: 0 }
  );

  async function handleCreateInvoice(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          ...invForm,
          client_id: Number(invForm.client_id),
          application_id: invForm.application_id ? Number(invForm.application_id) : null,
          subtotal: Number(invForm.subtotal),
          tax_rate: Number(invForm.tax_rate) || 0,
          currency,
        }),
      });
      onToast('success', 'Invoice created.');
      setInvModalOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not create invoice.');
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await apiRequest(`/api/invoices/${payTarget.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ ...payForm, amount: Number(payForm.amount) }),
      });
      onToast('success', 'Payment recorded and invoice balance updated.');
      setPayTarget(null);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not record payment.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Accounts & Finance"
        subtitle="Manage client invoices, record partial or full payments, and monitor outstanding receivables."
        action={
          <>
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/reports/export/invoices', 'star-erp-invoices.csv').catch((e) =>
                  onToast('error', e.message)
                )
              }
              className={btnSecondaryCls}
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>
            {hasRole('admin', 'manager', 'accountant') && (
              <button
                type="button"
                onClick={() => {
                  setInvForm({
                    client_id: lookups.clients[0] ? String(lookups.clients[0].id) : '',
                    application_id: '',
                    subtotal: '',
                    tax_rate: '0',
                    due_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
                    notes: '',
                  });
                  setInvModalOpen(true);
                }}
                className={btnPrimaryCls}
              >
                <Plus className="w-4 h-4" />
                <span>New Invoice</span>
              </button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatMetric label="Total Billed (Filtered)" value={formatCurrency(totals.billed, currency)} />
        <StatMetric label="Total Collected" value={formatCurrency(totals.collected, currency)} tone="positive" />
        <StatMetric label="Balance Receivable" value={formatCurrency(totals.balance, currency)} tone={totals.balance > 0 ? 'warning' : 'neutral'} />
      </div>

      <SegmentedFilter options={['All', 'Unpaid', 'Partial', 'Paid', 'Overdue', 'Void']} value={status} onChange={setStatus} />

      {loading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No invoices recorded"
          description="Create an invoice directly or convert an approved quotation."
          actionLabel={hasRole('admin', 'manager', 'accountant') ? 'Create Invoice' : undefined}
          onAction={hasRole('admin', 'manager', 'accountant') ? () => setInvModalOpen(true) : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Invoice No.</th>
                  <th className="text-left font-medium px-4 py-2.5">Client</th>
                  <th className="text-left font-medium px-4 py-2.5">Due Date</th>
                  <th className="text-right font-medium px-4 py-2.5">Total</th>
                  <th className="text-right font-medium px-4 py-2.5">Paid</th>
                  <th className="text-right font-medium px-4 py-2.5">Balance</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((inv) => {
                  const balance = Math.max(0, inv.total_amount - inv.paid_amount);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">{inv.invoice_no}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{inv.client_name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">{formatDate(inv.due_date)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-slate-900">{formatCurrency(inv.total_amount, inv.currency)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-emerald-700">{formatCurrency(inv.paid_amount, inv.currency)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-medium text-slate-900">{formatCurrency(balance, inv.currency)}</td>
                      <td className="px-4 py-3"><StatusText status={inv.status} /></td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {hasRole('admin', 'manager', 'accountant') && inv.status !== 'Paid' && inv.status !== 'Void' && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayTarget(inv);
                              setPayForm({
                                amount: String(balance),
                                payment_date: new Date().toISOString().slice(0, 10),
                                method: 'Bank Transfer',
                                reference_no: '',
                                notes: '',
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>Log Payment</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={invModalOpen} title="Create Invoice" size="md" onClose={() => setInvModalOpen(false)}>
        <form onSubmit={handleCreateInvoice} className="space-y-4">
          <FormField label="Client" required>
            <select required value={invForm.client_id} onChange={(e) => setInvForm({ ...invForm, client_id: e.target.value })} className={inputCls}>
              <option value="">Select client…</option>
              {lookups.clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label={`Subtotal (${currency})`} required>
              <input type="number" required min="0.01" step="0.01" value={invForm.subtotal} onChange={(e) => setInvForm({ ...invForm, subtotal: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Tax Rate (%)">
              <input type="number" min="0" max="100" step="0.1" value={invForm.tax_rate} onChange={(e) => setInvForm({ ...invForm, tax_rate: e.target.value })} className={inputCls} />
            </FormField>
          </div>
          <FormField label="Due Date" required>
            <input type="date" required value={invForm.due_date} onChange={(e) => setInvForm({ ...invForm, due_date: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Notes">
            <textarea rows={2} value={invForm.notes} onChange={(e) => setInvForm({ ...invForm, notes: e.target.value })} className={inputCls} />
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setInvModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Issue Invoice</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(payTarget)}
        title={`Record Payment · ${payTarget?.invoice_no || ''}`}
        subtitle={payTarget ? `Remaining balance: ${formatCurrency(Math.max(0, payTarget.total_amount - payTarget.paid_amount), payTarget.currency)}` : undefined}
        size="md"
        onClose={() => setPayTarget(null)}
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Amount" required>
              <input type="number" required min="0.01" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Payment Date" required>
              <input type="date" required value={payForm.payment_date} onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })} className={inputCls} />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Method">
              <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })} className={inputCls}>
                {['Bank Transfer', 'Wire', 'Card', 'Cash', 'Cheque'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </FormField>
            <FormField label="Reference No.">
              <input value={payForm.reference_no} onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })} className={inputCls} />
            </FormField>
          </div>
          <FormField label="Notes">
            <textarea rows={2} value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} className={inputCls} />
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPayTarget(null)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Save Payment</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
