import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, FileCheck2, Quote } from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Input } from '../components/Input';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { user, login } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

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
    if (!email.trim() || !email.includes('@')) {
      next.email = 'Please enter a valid email address.';
    }
    if (!password) {
      next.password = 'Please enter your password.';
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
      await login({
        email: email.trim(),
        password,
      });
      showToast({
        type: 'success',
        title: 'Signed in',
        message: 'Welcome back to your workspace.',
      });
      navigate('/dashboard');
    } catch (err) {
      setServerError(err.message || 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink">
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-16">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          {/* Editorial context column */}
          <div className="order-2 space-y-5 lg:order-1 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-ink-muted">
              <FileCheck2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>Evidence Desk Workspace</span>
            </div>

            <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
              Pick up every client clarification right where you left off.
            </h1>

            <p className="text-sm leading-relaxed text-ink-muted sm:text-base">
              Review open gaps, click any highlighted quote back to its message, send
              approved questions over Telegram or Gmail, and export versioned client briefs.
            </p>

            <div className="rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-desk-sm)]">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Evidence-backed guarantee
              </p>
              <p className="mt-2 text-sm text-ink">
                “Delivery on{' '}
                <mark className="evidence-quote font-medium">20 December 2026</mark>”
              </p>
              <div className="mt-3 space-y-1.5 text-xs text-ink-muted">
                <p className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-confirmed" aria-hidden="true" />
                  Zero unverified guesses — developer edits stay clearly marked
                </p>
                <p className="flex items-center gap-1.5">
                  <Quote className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                  Scope changes automatically version briefs & invalidate stale sign-offs
                </p>
              </div>
            </div>
          </div>

          {/* Auth card (first on mobile) */}
          <div className="order-1 lg:order-2 lg:col-span-6">
            <Card
              padding="p-6 sm:p-8"
              className="animate-desk-enter mx-auto max-w-md shadow-[var(--shadow-desk-md)]"
            >
              <h2 className="font-display text-2xl font-bold text-ink">Sign in</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Access your BriefReady projects.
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
                  label="Email"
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
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                  }}
                  error={errors.password}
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
                  Sign in
                </Button>
              </form>

              <p className="mt-5 text-center text-sm text-ink-muted">
                New to BriefReady?{' '}
                <Link
                  to="/register"
                  className="font-semibold text-accent hover:underline"
                >
                  Create an account
                </Link>
              </p>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
