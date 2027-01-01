import { useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { inputCls, btnPrimaryCls, FormField } from '../components/ui.tsx';

export function AuthView() {
  const { needsSetup, hasBootstrapEnv, login, setupAdmin, companyName } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(needsSetup ? 'starinternationalcert@gmail.com' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (needsSetup) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }
    setSubmitting(true);
    try {
      if (needsSetup) {
        await setupAdmin({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
          bootstrap_passcode: bootstrapPasscode || undefined,
        });
      } else {
        await login(email.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white">
      {/* Left Architectural Panel */}
      <div className="relative hidden lg:flex lg:col-span-6 bg-slate-950 overflow-hidden items-stretch">
        <img
          src="/src/assets/images/star_iso_architecture_1798808232643.jpg"
          alt="Star International Certification Services headquarters facade"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-85"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/55 to-slate-950/25" />
        <div className="relative z-10 flex flex-col justify-between p-12 text-white w-full">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-white/15 border border-white/25 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-white" />
            </div>
            <span className="font-display text-sm font-semibold tracking-tight whitespace-nowrap">
              {companyName}
            </span>
          </div>

          <div className="max-w-md">
            <h1 className="font-display text-3xl font-semibold leading-tight tracking-tight text-balance">
              Unified ERP for ISO certification operations
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-slate-200/90">
              Manage CRM leads, partner networks, ISO applications, certification bodies, documents,
              quotations, accounts, certificates, and follow-ups inside a single role-isolated workspace.
            </p>
            <div className="mt-8 pt-6 border-t border-white/15 grid grid-cols-3 gap-6 text-xs text-slate-200">
              <div>
                <p className="font-mono text-base font-semibold text-white">15</p>
                <p className="mt-0.5 text-slate-300">ERP Modules</p>
              </div>
              <div>
                <p className="font-mono text-base font-semibold text-white">5</p>
                <p className="mt-0.5 text-slate-300">Access Roles</p>
              </div>
              <div>
                <p className="font-mono text-base font-semibold text-white">$0</p>
                <p className="mt-0.5 text-slate-300">Free-Tier Stack</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span>SQLite Relational Database</span>
            <span aria-hidden="true">·</span>
            <span>Partner Data Isolation</span>
            <span aria-hidden="true">·</span>
            <span>No Paid APIs</span>
          </div>
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="lg:col-span-6 flex items-center justify-center px-6 py-12 bg-slate-50 lg:bg-white">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-8 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-slate-900 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-white" />
            </div>
            <span className="font-display text-sm font-semibold text-slate-900">{companyName}</span>
          </div>

          <div className="mb-8">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 mb-2">
              <Lock className="w-3.5 h-3.5" />
              <span>{needsSetup ? 'Initial Administrator Setup' : 'Workspace Sign In'}</span>
            </div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              {needsSetup ? 'Claim your admin account' : 'Sign in to Star ERP'}
            </h2>
            <p className="mt-2 text-sm text-slate-500">
              {needsSetup
                ? 'Firebase setup was skipped, so this ERP runs on a free embedded SQLite database with server-side salted password hashing. Create the first administrator account to lock setup.'
                : 'Enter your assigned email and password to access your role-permitted modules.'}
            </p>
          </div>

          {error && (
            <div className="mb-5 px-3.5 py-2.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {needsSetup && (
              <FormField label="Full Name" required>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Managing Director"
                  className={inputCls}
                />
              </FormField>
            )}

            <FormField label="Email Address" required>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className={inputCls}
              />
            </FormField>

            <FormField label="Password" required hint={needsSetup ? 'Minimum 8 characters. Hashed on the server with scrypt.' : undefined}>
              <input
                type="password"
                required
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'Create a strong password' : 'Enter password'}
                className={inputCls}
              />
            </FormField>

            {needsSetup && (
              <FormField label="Confirm Password" required>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className={inputCls}
                />
              </FormField>
            )}

            {needsSetup && hasBootstrapEnv && (
              <FormField label="Server Bootstrap Passcode" required>
                <input
                  type="password"
                  required
                  value={bootstrapPasscode}
                  onChange={(e) => setBootstrapPasscode(e.target.value)}
                  placeholder="ADMIN_BOOTSTRAP_PASSCODE"
                  className={inputCls}
                />
              </FormField>
            )}

            <button type="submit" disabled={submitting} className={`${btnPrimaryCls} w-full py-2.5 mt-2`}>
              <span>
                {submitting
                  ? 'Please wait…'
                  : needsSetup
                    ? 'Create Administrator Account'
                    : 'Sign In'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-8 pt-6 border-t border-slate-200 text-xs text-slate-500 space-y-1.5">
            <p className="font-medium text-slate-700">Free-Tier Architecture Note</p>
            <p>
              Running on Node.js, Express, React, and built-in SQLite with zero paid subscriptions or
              billing activated. Session tokens stay in memory only and never use localStorage as a database.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
