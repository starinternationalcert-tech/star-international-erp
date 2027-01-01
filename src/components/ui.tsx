import type { ReactNode } from 'react';
import { X, Search, AlertCircle, CheckCircle2, Info } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
    </div>
  );
}

export function StatMetric({
  label,
  value,
  meta,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  meta?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'accent';
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-emerald-700'
      : tone === 'warning'
        ? 'text-amber-700'
        : tone === 'danger'
          ? 'text-red-700'
          : tone === 'accent'
            ? 'text-blue-700'
            : 'text-slate-900';

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <span className={`mt-2 text-2xl font-semibold font-mono tabular-nums tracking-tight ${toneClass}`}>
        {value}
      </span>
      {meta && <span className="mt-1.5 text-xs text-slate-500">{meta}</span>}
    </div>
  );
}

// Zero-pill clean status label (paired text + subtle semantic color, never capsule chips)
export function StatusText({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let color = 'text-slate-600';
  let marker = 'bg-slate-400';

  if (['active', 'valid', 'paid', 'approved', 'won', 'completed', 'certificate issued', 'converted'].includes(s)) {
    color = 'text-emerald-700';
    marker = 'bg-emerald-600';
  } else if (
    ['pending', 'pending review', 'sent', 'partial', 'expiring soon', 'in progress', 'draft', 'negotiation', 'proposal sent', 'revision required', 'medium', 'high'].includes(s)
  ) {
    color = 'text-amber-700';
    marker = 'bg-amber-600';
  } else if (['overdue', 'expired', 'rejected', 'lost', 'suspended', 'withdrawn', 'void', 'urgent', 'cancelled', 'inactive'].includes(s)) {
    color = 'text-red-700';
    marker = 'bg-red-600';
  } else if (['new', 'contacted', 'qualified', 'inquiry', 'application review', 'stage 1 audit', 'stage 2 audit', 'technical review', 'open'].includes(s)) {
    color = 'text-blue-700';
    marker = 'bg-blue-600';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${color}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${marker}`} aria-hidden="true" />
      {status}
    </span>
  );
}

export function SegmentedFilter({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onChange(opt)}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            value === opt
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search records…',
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="relative w-full sm:w-72">
      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
      />
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  size = 'lg',
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  size?: 'md' | 'lg' | 'xl';
  children: ReactNode;
}) {
  if (!open) return null;
  const maxW = size === 'md' ? 'max-w-lg' : size === 'xl' ? 'max-w-3xl' : 'max-w-2xl';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxW} bg-white border border-slate-200 rounded-xl shadow-xl max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="py-12 px-6 text-center bg-white border border-slate-200 rounded-lg">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function FormField({
  label,
  required,
  hint,
  children,
  className = '',
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-xs font-medium text-slate-700 mb-1.5">
        {label}
        {required && <span className="text-red-600 ml-0.5">*</span>}
      </span>
      {children}
      {hint && <span className="block mt-1 text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';

export const btnPrimaryCls =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer';

export const btnSecondaryCls =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer';

export const btnDangerGhostCls =
  'inline-flex items-center justify-center px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded transition-colors whitespace-nowrap cursor-pointer';

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const styles =
    toast.type === 'success'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : toast.type === 'error'
        ? 'bg-red-50 border-red-200 text-red-900'
        : 'bg-blue-50 border-blue-200 text-blue-900';
  const Icon = toast.type === 'success' ? CheckCircle2 : toast.type === 'error' ? AlertCircle : Info;
  return (
    <div className="fixed bottom-5 right-5 z-[60] max-w-sm">
      <div className={`flex items-start gap-2.5 px-4 py-3 border rounded-lg shadow-lg text-sm ${styles}`}>
        <Icon className="w-4 h-4 mt-0.5 shrink-0" />
        <span className="flex-1">{toast.message}</span>
        <button type="button" onClick={onDismiss} className="opacity-60 hover:opacity-100 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 h-11">
            {Array.from({ length: cols }).map((__, c) => (
              <div
                key={c}
                className="h-3 bg-slate-200/80 rounded animate-pulse"
                style={{ width: c === 0 ? '18%' : `${Math.floor(70 / cols)}%` }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
