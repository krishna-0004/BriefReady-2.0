import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  HelpCircle,
  MessageCircleQuestion,
  MessageSquareQuote,
  Quote,
  Sparkles,
} from 'lucide-react';
import { AppHeader } from '../components/AppHeader';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';

const DEMO_FRAGMENTS = [
  {
    id: 'goal',
    prefix: 'I need a modern ',
    quote: 'website for my restaurant',
    suffix: ' with online booking. Finish it ASAP.',
    group: 'Goal & industry',
    reqLabel: 'Restaurant website scope',
    reqValue: 'Website for restaurant diners & info',
    status: 'confirmed',
    questionTarget: 'Pages & menu',
    question: 'Which pages do you want visitors to see first?',
    options: ['Home, Menu & Contact', 'Menu + Reservation page', 'Full catering showcase', 'Something else'],
  },
  {
    id: 'booking',
    prefix: 'I need a modern website for my restaurant with ',
    quote: 'online booking',
    suffix: '. Finish it ASAP.',
    group: 'Core user flow',
    reqLabel: 'Booking workflow',
    reqValue: 'Online booking requested — exact reservation flow unclear',
    status: 'unclear',
    questionTarget: 'Core flow',
    question: 'What should online booking handle first?',
    options: ['Table reservations only', 'Table + takeaway orders', 'Private dining enquiries', 'Something else'],
  },
  {
    id: 'deadline',
    prefix: 'I need a modern website for my restaurant with online booking. Finish it ',
    quote: 'ASAP',
    suffix: '.',
    group: 'Deadline',
    reqLabel: 'Target launch date',
    reqValue: 'Client asked for “ASAP” — exact date needed',
    status: 'unclear',
    questionTarget: 'Deadline',
    question: 'Which launch date works best for your restaurant?',
    options: ['Within 3 weeks', '20 December 2026', 'Next month', 'Something else'],
  },
];

const THREE_STEPS = [
  {
    step: '01',
    title: 'Capture every word verbatim',
    description:
      'Paste messages manually, sync a chosen Gmail thread, or link a single-use Telegram chat. Original client phrasing stays untouched.',
    icon: MessageSquareQuote,
  },
  {
    step: '02',
    title: 'Inspect evidence-backed gaps',
    description:
      'Every checklist item links to its exact quote with one click. Vague phrases like “modern” or “ASAP” turn into plain-language options.',
    icon: ClipboardCheck,
  },
  {
    step: '03',
    title: 'Version & record approval',
    description:
      'Share crisp draft briefs, export clean PDFs, and lock sign-off to an exact version. Scope edits create a new draft automatically.',
    icon: FileCheck2,
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const [activeIdx, setActiveIdx] = useState(0);
  const [sweepKey, setSweepKey] = useState(1);
  const [userInteracted, setUserInteracted] = useState(false);

  // Brief one-time guided reveal on load (respects reduced motion, stops after landing on step 2 or on user click)
  useEffect(() => {
    if (userInteracted) return undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      setActiveIdx(1);
      return undefined;
    }
    const timer = setTimeout(() => {
      setActiveIdx(1);
      setSweepKey((k) => k + 1);
    }, 950);
    return () => clearTimeout(timer);
  }, [userInteracted]);

  const active = DEMO_FRAGMENTS[activeIdx] || DEMO_FRAGMENTS[1];

  const handleSelectFragment = (idx) => {
    setUserInteracted(true);
    setActiveIdx(idx);
    setSweepKey((k) => k + 1);
  };

  return (
    <div className="min-h-screen bg-paper text-ink">
      <AppHeader />

      {/* Hero + Animated Interactive Evidence Preview */}
      <section className="desk-grid-bg border-b border-border/80">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="animate-desk-enter lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-ink-muted shadow-xs">
                <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>The evidence desk for software briefs</span>
              </div>

              <h1 className="mt-5 font-display text-4xl font-bold leading-[1.08] tracking-tight text-ink sm:text-5xl">
                Turn vague client messages into an approved brief.
              </h1>

              <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
                Collect requests across pasted notes, Telegram, and Gmail, tie every
                requirement directly to a quoted client sentence, resolve unclear gaps,
                and lock sign-off cleanly before development starts.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link to={user ? '/dashboard' : '/register'}>
                  <Button size="lg">
                    <span>{user ? 'Open workspace' : 'Create your workspace'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </Link>
                {!user && (
                  <Link to="/login">
                    <Button variant="secondary" size="lg">
                      Sign in
                    </Button>
                  </Link>
                )}
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-confirmed" aria-hidden="true" />
                  Quote-verified extraction
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-confirmed" aria-hidden="true" />
                  Manual, Telegram & Gmail
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-confirmed" aria-hidden="true" />
                  Versioned PDF approvals
                </span>
              </div>
            </div>

            {/* Interactive Evidence Transformation Card */}
            <div className="animate-desk-enter lg:col-span-6">
              <Card
                padding="p-5 sm:p-6"
                className="border-border-strong/60 bg-surface shadow-[var(--shadow-desk-lg)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      Interactive evidence flow
                    </p>
                    <p className="mt-0.5 font-display text-base font-semibold text-ink">
                      Click a phrase to trace evidence
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {DEMO_FRAGMENTS.map((frag, idx) => (
                      <button
                        key={frag.id}
                        type="button"
                        onClick={() => handleSelectFragment(idx)}
                        aria-pressed={activeIdx === idx}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                          activeIdx === idx
                            ? 'border-accent bg-accent text-white'
                            : 'border-border bg-paper text-ink-muted hover:border-border-strong hover:text-ink'
                        }`}
                      >
                        “{frag.quote}”
                      </button>
                    ))}
                  </div>
                </div>

                {/* Step 1: Client sentence with sweep highlight */}
                <div className="mt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    1. Client message
                  </p>
                  <blockquote className="mt-1.5 rounded-xl border border-border bg-paper/80 p-3.5 text-sm leading-relaxed text-ink">
                    “{active.prefix}
                    <mark
                      key={`${active.id}-${sweepKey}`}
                      className="evidence-quote evidence-sweep font-semibold"
                    >
                      {active.quote}
                    </mark>
                    {active.suffix}”
                  </blockquote>
                </div>

                {/* Step 2: Extracted Requirement */}
                <div
                  key={`req-${active.id}`}
                  className="animate-panel-fade mt-4 rounded-xl border border-border bg-paper/60 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      2. Checklist item · {active.group}
                    </span>
                    <StatusBadge status={active.status} />
                  </div>
                  <p className="mt-1.5 font-display text-sm font-semibold text-ink">
                    {active.reqLabel}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">{active.reqValue}</p>
                  <span className="mt-2 inline-flex items-center gap-1 rounded bg-highlight/80 px-2 py-0.5 text-[11px] font-medium text-ink">
                    <Quote className="h-3 w-3" aria-hidden="true" />
                    “{active.quote}”
                  </span>
                </div>

                {/* Step 3: Generated Plain-Language Question */}
                <div
                  key={`q-${active.id}`}
                  className="animate-panel-fade mt-3 rounded-xl border border-accent/25 bg-accent-soft/40 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
                      <MessageCircleQuestion className="h-3.5 w-3.5" aria-hidden="true" />
                      3. Priority question · {active.questionTarget}
                    </span>
                    <Badge icon={HelpCircle} label="Ready to send" tone="accent" />
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-ink">
                    {active.question}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {active.options.map((opt) => (
                      <span
                        key={opt}
                        className="rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted"
                      >
                        {opt}
                      </span>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </div>
      </section>

      {/* Three Steps */}
      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">
            How it works
          </p>
          <h2 className="mt-1.5 font-display text-2xl font-bold text-ink sm:text-3xl">
            Three deliberate steps from kickoff note to signed PDF.
          </h2>
        </div>

        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {THREE_STEPS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Card
                key={item.step}
                interactive
                style={{ '--stagger-index': idx }}
                className="animate-desk-stagger flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-paper text-accent">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="font-display text-sm font-bold text-ink-muted">
                      {item.step}
                    </span>
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold text-ink">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    {item.description}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-4 rounded-2xl border border-border bg-surface px-6 py-6 shadow-[var(--shadow-desk-sm)] sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-xl font-bold text-ink">
              Try the live restaurant workflow in seconds.
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Create your account and click “Load restaurant demo” inside the dashboard.
            </p>
          </div>
          <Link to={user ? '/dashboard' : '/register'} className="shrink-0">
            <Button size="lg">
              <span>{user ? 'Go to dashboard' : 'Start free workspace'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Link>
        </div>
      </section>
    </div>
  );
}
