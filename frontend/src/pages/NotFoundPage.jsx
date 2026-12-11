import { Link } from 'react-router-dom';
import { ArrowLeft, FileSearch } from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { useAuth } from '../context/AuthContext';

export function NotFoundPage() {
  const { user } = useAuth();

  return (
    <div className="min-h-screen bg-paper">
      <AppHeader />
      <main className="mx-auto flex max-w-lg flex-col items-center px-4 py-16 text-center sm:py-24">
        <Card className="animate-desk-enter flex w-full flex-col items-center py-10">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-paper text-accent">
            <FileSearch className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-accent">
            404
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold text-ink">
            Page not found
          </h1>
          <p className="mt-2 max-w-sm text-sm text-ink-muted">
            The project or page you requested does not exist or has been moved.
          </p>
          <Link to={user ? '/dashboard' : '/'} className="mt-6">
            <Button variant="secondary">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {user ? 'Back to dashboard' : 'Back to home'}
            </Button>
          </Link>
        </Card>
      </main>
    </div>
  );
}
