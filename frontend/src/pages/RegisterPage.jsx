import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, FileCheck2, ShieldCheck } from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Input } from '../components/Input';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';

export function RegisterPage() {
  const { user, register } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return <Navigate to="/dashboard" replace />;
  }

  const validate = () => {
    const next = {};
    if (!name.trim()) next.name = 'Please enter your name.';
    if (!email.trim() || !email.includes('@')) {
      next.email = 'Please enter a valid work email.';
    }
    if (password.length < 8) {
      next.password = 'Password must be at least 8 characters long.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setServerError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      await register({
        name: name.trim(),
        email: email.trim(),
        password,
      });
      showToast({
        type: 'success',
        title: 'Account created',
        message: 'Welcome to BriefReady.',
      });
      navigate('/dashboard');
    } catch (err) {
      setServerError(err.message || 'Unable to register');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink">
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-16">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          {/* Editorial onboarding benefits (second on mobile, left on desktop) */}
          <div className="order-2 space-y-5 lg:order-1 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-ink-muted">
              <FileCheck2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>Start in under a minute</span>
            </div>

            <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
              Clear requirements before you write a single line of code.
            </h1>

            <p className="text-sm leading-relaxed text-ink-muted sm:text-base">
              Built for freelancers, small product teams, and studio leads who want an
              auditable trail from first vague inquiry to client-approved brief.
            </p>

            <ul className="space-y-3 rounded-xl border border-border bg-surface p-4 text-sm text-ink shadow-[var(--shadow-desk-sm)]">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-confirmed" aria-hidden="true" />
                <span>
                  Tailored per-project checklists instead of generic one-size-fits-all templates
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-confirmed" aria-hidden="true" />
                <span>
                  Plain-English client questions with structured options and colour swatches
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span>
                  Explicit AI consent gating and full owner-isolated project storage
                </span>
              </li>
            </ul>
          </div>

          {/* Auth card (first on mobile) */}
          <div className="order-1 lg:order-2 lg:col-span-6">
            <Card
              padding="p-6 sm:p-8"
              className="animate-desk-enter mx-auto max-w-md shadow-[var(--shadow-desk-md)]"
            >
              <h2 className="font-display text-2xl font-bold text-ink">
                Create an account
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Start organizing client requests into evidence-backed briefs.
              </p>

              {serverError && (
                <div
                  role="alert"
                  className="mt-4 rounded-lg border border-missing/30 bg-missing-soft px-3.5 py-2.5 text-sm text-missing"
                >
                  {serverError}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
                <Input
                  label="Full name"
                  type="text"
                  autoComplete="name"
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (errors.name) setErrors((prev) => ({ ...prev, name: '' }));
                  }}
                  error={errors.name}
                />
                <Input
                  label="Work email"
                  type="email"
                  autoComplete="email"
                  placeholder="alex@studio.dev"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                  }}
                  error={errors.email}
                />
                <Input
                  label="Password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                  }}
                  error={errors.password}
                  helperText="Minimum 8 characters."
                  rightElement={
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="rounded p-1 text-ink-muted hover:text-ink cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  }
                />

                <Button
                  type="submit"
                  loading={submitting}
                  className="mt-2 w-full"
                >
                  Create account
                </Button>
              </form>

              <p className="mt-5 text-center text-sm text-ink-muted">
                Already have an account?{' '}
                <Link to="/login" className="font-semibold text-accent hover:underline">
                  Sign in
                </Link>
              </p>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
