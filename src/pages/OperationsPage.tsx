import { useState, useEffect, useCallback, type FormEvent, type ChangeEvent } from 'react';
import { Plus, Download, Trash2, Check, CheckCheck, Pencil } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile, formatDate, formatFileSize, ROLE_LABELS } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  PageHeader,
  SegmentedFilter,
  SearchInput,
  StatusText,
  Modal,
  FormField,
  EmptyState,
  TableSkeleton,
  inputCls,
  btnPrimaryCls,
  btnSecondaryCls,
} from '../components/ui.tsx';
import type { DocumentRecord, AuthUser, TaskItem, NotificationItem, Lookups } from '../types/erp.ts';

// ============================================================================
// DOCUMENT MANAGEMENT
// ============================================================================

const DOC_CATEGORIES = [
  'All',
  'Application Form',
  'Audit Report',
  'Quality Manual',
  'Certificate Draft',
  'Contract',
  'Invoice',
  'ID/Registration',
  'Other',
];

export function DocumentsPage({
  lookups,
  onToast,
}: {
  lookups: Lookups;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { hasRole } = useAuth();
  const [rows, setRows] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    title: '',
    category: 'Application Form',
    client_id: '',
    application_id: '',
    status: 'Pending Review',
    notes: '',
  });
  const [selectedFile, setSelectedFile] = useState<{ name: string; type: string; base64: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (category !== 'All') qs.set('category', category);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ data: DocumentRecord[] }>(`/api/documents?${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load documents.');
    } finally {
      setLoading(false);
    }
  }, [category, search, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onToast('error', 'File exceeds the 5 MB free-tier upload limit.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSelectedFile({
        name: file.name,
        type: file.type || 'application/octet-stream',
        base64: String(reader.result || ''),
      });
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/documents', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          original_filename: selectedFile?.name || '',
          mime_type: selectedFile?.type || '',
          file_base64: selectedFile?.base64 || '',
        }),
      });
      onToast('success', 'Document saved to local server storage.');
      setModalOpen(false);
      setSelectedFile(null);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Upload failed.');
    }
  }

  async function updateStatus(id: number, nextStatus: string) {
    try {
      await apiRequest(`/api/documents/${id}`, { method: 'PUT', body: JSON.stringify({ status: nextStatus }) });
      onToast('success', `Marked ${nextStatus}.`);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/documents/${id}`, { method: 'DELETE' });
      onToast('success', 'Document deleted.');
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Document Management"
        subtitle="Upload audit evidence, quality manuals, and contracts (up to 5 MB free local storage with partner isolation)."
        action={
          <button
            type="button"
            onClick={() => {
              setForm({ title: '', category: 'Application Form', client_id: '', application_id: '', status: 'Pending Review', notes: '' });
              setSelectedFile(null);
              setModalOpen(true);
            }}
            className={btnPrimaryCls}
          >
            <Plus className="w-4 h-4" />
            <span>Upload Document</span>
          </button>
        }
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SegmentedFilter options={['All', 'Application Form', 'Audit Report', 'Quality Manual', 'Certificate Draft', 'Contract']} value={category} onChange={setCategory} />
        <SearchInput value={search} onChange={setSearch} placeholder="Search title, client, file…" />
      </div>

      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No documents stored"
          description="Upload client application forms, audit reports, or registration files."
          actionLabel="Upload First Document"
          onAction={() => setModalOpen(true)}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Title & File</th>
                  <th className="text-left font-medium px-4 py-2.5">Category</th>
                  <th className="text-left font-medium px-4 py-2.5">Client</th>
                  <th className="text-right font-medium px-4 py-2.5">Size</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{d.title}</p>
                      <p className="text-xs text-slate-500 font-mono">{d.original_filename || 'Metadata record'}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{d.category}</td>
                    <td className="px-4 py-3 text-xs text-slate-700">{d.client_name || 'General'}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-600">{formatFileSize(d.file_size)}</td>
                    <td className="px-4 py-3"><StatusText status={d.status} /></td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {d.original_filename && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthenticatedFile(`/api/documents/${d.id}/download`, d.original_filename).catch((e) =>
                                onToast('error', e.message)
                              )
                            }
                            aria-label="Download file"
                            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {hasRole('admin', 'manager') && d.status !== 'Approved' && (
                          <button
                            type="button"
                            onClick={() => updateStatus(d.id, 'Approved')}
                            aria-label="Approve document"
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {hasRole('admin', 'manager') && (
                          <button
                            type="button"
                            onClick={() => handleDelete(d.id)}
                            aria-label="Delete document"
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          >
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

      <Modal open={modalOpen} title="Upload Document" size="md" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Document Title" required>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputCls} />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Category">
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputCls}>
                {DOC_CATEGORIES.filter((c) => c !== 'All').map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </FormField>
            <FormField label="Client">
              <select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} className={inputCls}>
                <option value="">General / Internal</option>
                {lookups.clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Attach File (PDF, Word, Excel, CSV, TXT, Image · max 5 MB)">
            <input type="file" onChange={handleFileChange} className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-slate-100 file:text-slate-800 hover:file:bg-slate-200 cursor-pointer" />
          </FormField>
          <FormField label="Notes">
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Save Document</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ============================================================================
// EMPLOYEES & ROLE-BASED ACCESS ACCOUNTS
// ============================================================================

export function EmployeesPage({
  lookups,
  onLookupsChange,
  onToast,
}: {
  lookups: Lookups;
  onLookupsChange: () => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { hasRole } = useAuth();
  const [rows, setRows] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AuthUser | null>(null);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'employee',
    department: 'Operations',
    job_title: 'Coordinator',
    phone: '',
    partner_id: '',
    is_active: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ data: AuthUser[] }>('/api/employees');
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load team accounts.');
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
      full_name: '',
      email: '',
      password: '',
      role: 'employee',
      department: 'Operations',
      job_title: 'Certification Coordinator',
      phone: '',
      partner_id: '',
      is_active: true,
    });
    setModalOpen(true);
  }

  function openEdit(u: AuthUser) {
    setEditing(u);
    setForm({
      full_name: u.full_name,
      email: u.email,
      password: '',
      role: u.role,
      department: u.department,
      job_title: u.job_title,
      phone: u.phone,
      partner_id: u.partner_id ? String(u.partner_id) : '',
      is_active: Boolean(u.is_active),
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    try {
      if (editing) {
        await apiRequest(`/api/employees/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            full_name: form.full_name,
            role: form.role,
            department: form.department,
            job_title: form.job_title,
            phone: form.phone,
            partner_id: form.role === 'partner' ? Number(form.partner_id) : null,
            is_active: form.is_active,
            new_password: form.password || undefined,
          }),
        });
        onToast('success', 'User updated.');
      } else {
        await apiRequest('/api/employees', {
          method: 'POST',
          body: JSON.stringify({
            ...form,
            partner_id: form.role === 'partner' ? Number(form.partner_id) : null,
          }),
        });
        onToast('success', 'Account created.');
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
        title="Employees & Access Accounts"
        subtitle="Manage internal staff, auditors, finance users, and isolated Partner Portal logins."
        action={
          hasRole('admin') ? (
            <button type="button" onClick={openNew} className={btnPrimaryCls}>
              <Plus className="w-4 h-4" />
              <span>Add User</span>
            </button>
          ) : undefined
        }
      />
      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Name</th>
                  <th className="text-left font-medium px-4 py-2.5">Email</th>
                  <th className="text-left font-medium px-4 py-2.5">Role</th>
                  <th className="text-left font-medium px-4 py-2.5">Department / Scope</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{u.full_name}</p>
                      <p className="text-xs text-slate-500">{u.job_title}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{u.email}</td>
                    <td className="px-4 py-3 text-xs text-slate-800">{ROLE_LABELS[u.role] || u.role}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {u.role === 'partner' ? u.partner_name || 'Unlinked Partner' : u.department}
                    </td>
                    <td className="px-4 py-3"><StatusText status={u.is_active ? 'Active' : 'Inactive'} /></td>
                    <td className="px-4 py-3 text-right">
                      {hasRole('admin') && (
                        <button type="button" onClick={() => openEdit(u)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer">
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

      <Modal open={modalOpen} title={editing ? 'Edit User Account' : 'Create User Account'} size="md" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Full Name" required>
            <input required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className={inputCls} />
          </FormField>
          {!editing && (
            <FormField label="Email" required>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
            </FormField>
          )}
          <FormField label={editing ? 'Reset Password (optional)' : 'Password (min 8 chars)'} required={!editing}>
            <input type="password" required={!editing} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputCls} />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Role" required>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={inputCls}>
                <option value="admin">Administrator</option>
                <option value="manager">Operations Manager</option>
                <option value="accountant">Finance / Accounts</option>
                <option value="employee">Staff / Auditor</option>
                <option value="partner">Partner Portal</option>
              </select>
            </FormField>
            <FormField label="Department">
              <input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className={inputCls} />
            </FormField>
          </div>
          {form.role === 'partner' && (
            <FormField label="Linked Partner Organization (Enforces Data Isolation)" required>
              <select required value={form.partner_id} onChange={(e) => setForm({ ...form, partner_id: e.target.value })} className={inputCls}>
                <option value="">Select partner…</option>
                {lookups.partners.map((p) => <option key={p.id} value={p.id}>{p.company_name}</option>)}
              </select>
            </FormField>
          )}
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Job Title">
              <input value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} className={inputCls} />
            </FormField>
            <FormField label="Phone">
              <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
            </FormField>
          </div>
          {editing && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              Account Active
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>{editing ? 'Save Changes' : 'Create Account'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ============================================================================
// TASKS & FOLLOW-UPS
// ============================================================================

export function TasksPage({
  lookups,
  onToast,
}: {
  lookups: Lookups;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const { user, hasRole } = useAuth();
  const [rows, setRows] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    module: 'CRM',
    assigned_to: '',
    priority: 'Medium',
    due_date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = status !== 'All' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await apiRequest<{ data: TaskItem[] }>(`/api/tasks${qs}`);
      setRows(res.data);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load tasks.');
    } finally {
      setLoading(false);
    }
  }, [status, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/tasks', { method: 'POST', body: JSON.stringify(form) });
      onToast('success', 'Task scheduled.');
      setModalOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  }

  async function toggleDone(task: TaskItem) {
    const next = task.status === 'Completed' ? 'Open' : 'Completed';
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: 'PUT', body: JSON.stringify({ status: next }) });
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/tasks/${id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tasks & Follow-ups"
        subtitle="Automatically lists lead follow-up dates from CRM along with scheduled client calls, document reviews, and renewal reminders."
        action={
          <button
            type="button"
            onClick={() => {
              setForm({ title: '', description: '', module: 'CRM', assigned_to: '', priority: 'Medium', due_date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) });
              setModalOpen(true);
            }}
            className={btnPrimaryCls}
          >
            <Plus className="w-4 h-4" />
            <span>New Task</span>
          </button>
        }
      />

      <SegmentedFilter options={['All', 'Open', 'In Progress', 'Completed']} value={status} onChange={setStatus} />

      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No tasks or follow-ups scheduled"
          description="Set a Next Follow-up Date on any lead in CRM & Leads or create a task here to track upcoming calls and reminders."
          actionLabel="Create First Task"
          onAction={() => setModalOpen(true)}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden divide-y divide-slate-100">
          {rows.map((t) => (
            <div key={t.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70">
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => toggleDone(t)}
                  aria-label="Toggle task complete"
                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                    t.status === 'Completed'
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'border-slate-300 hover:border-blue-600'
                  }`}
                >
                  {t.status === 'Completed' && <Check className="w-3 h-3" />}
                </button>
                <div className="min-w-0">
                  <p className={`text-sm font-medium ${t.status === 'Completed' ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                    {t.title}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t.module === 'CRM' && t.related_id ? 'Lead Follow-up' : t.module} · {t.priority} Priority{t.assigned_name ? ` · ${t.assigned_name}` : ''}
                    {t.description ? ` · ${t.description}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <StatusText status={t.status} />
                <span className="font-mono text-xs text-slate-500 whitespace-nowrap">{formatDate(t.due_date)}</span>
                {hasRole('admin', 'manager', 'employee') && (
                  <button type="button" onClick={() => handleDelete(t.id)} className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} title="Schedule Task" size="md" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <FormField label="Task Title" required>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputCls} />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Module">
              <select value={form.module} onChange={(e) => setForm({ ...form, module: e.target.value })} className={inputCls}>
                {['General', 'CRM', 'Clients', 'Applications', 'Documents', 'Finance', 'Certificates'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </FormField>
            <FormField label="Priority">
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={inputCls}>
                {['Low', 'Medium', 'High', 'Urgent'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Due Date">
              <input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} className={inputCls} />
            </FormField>
            {user?.role !== 'partner' && (
              <FormField label="Assign To">
                <select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })} className={inputCls}>
                  <option value="">Unassigned</option>
                  {lookups.employees.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </FormField>
            )}
          </div>
          <FormField label="Details">
            <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className={btnSecondaryCls}>Cancel</button>
            <button type="submit" className={btnPrimaryCls}>Create Task</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ============================================================================
// NOTIFICATIONS
// ============================================================================

export function NotificationsPage({
  onUnreadChange,
  onToast,
}: {
  onUnreadChange: (count: number) => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const [rows, setRows] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ data: NotificationItem[] }>('/api/notifications');
      setRows(res.data);
      onUnreadChange(res.data.filter((n) => !n.is_read).length);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange, onToast]);

  useEffect(() => {
    load();
  }, [load]);

  async function markAllRead() {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function markRead(id: number) {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle="System alerts for new leads, ISO applications, issued certificates, and logged payments."
        action={
          <button type="button" onClick={markAllRead} className={btnSecondaryCls}>
            <CheckCheck className="w-4 h-4" />
            <span>Mark All Read</span>
          </button>
        }
      />
      {loading ? (
        <TableSkeleton rows={4} cols={3} />
      ) : rows.length === 0 ? (
        <EmptyState title="All caught up" description="Activity alerts will appear here automatically as records are created." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {rows.map((n) => (
            <div
              key={n.id}
              className={`px-5 py-3.5 flex items-start justify-between gap-4 ${n.is_read ? 'opacity-70' : 'bg-blue-50/30'}`}
            >
              <div>
                <p className="text-sm font-medium text-slate-900">{n.title}</p>
                <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                  {n.category} · {n.created_at}
                </p>
              </div>
              {!n.is_read && (
                <button
                  type="button"
                  onClick={() => markRead(n.id)}
                  className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Mark read
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
