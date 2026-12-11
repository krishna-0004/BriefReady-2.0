import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Wrench,
} from 'lucide-react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Textarea } from '../../components/Textarea';
import { CHANNEL_META, formatDateTime } from '../../lib/formatters';
import { AnalysisProgress } from './AnalysisProgress';
import { HighlightedText } from './HighlightedText';

export function ConversationPanel({
  project,
  messages,
  highlightTarget,
  analyzing,
  submittingMessage,
  consenting,
  onGrantConsent,
  onSendMessage,
  onRunAnalysis,
  composerRef = null,
}) {
  const [sender, setSender] = useState('client');
  const [text, setText] = useState('');
  const [textError, setTextError] = useState('');
  const messageRefs = useRef(new Map());

  useEffect(() => {
    if (!highlightTarget?.messageId) return;
    const el = messageRefs.current.get(highlightTarget.messageId);
    if (el && typeof el.scrollIntoView === 'function') {
      const reduced = window.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      )?.matches;
      el.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'center',
      });
    }
  }, [highlightTarget]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim()) {
      setTextError('Paste or type a message first.');
      return;
    }
    setTextError('');
    const result = await onSendMessage({ sender, text });
    if (result === true || result?.ok) {
      setText('');
    } else if (result?.duplicate && result?.message) {
      setTextError(result.message);
    }
  };

  const hasConsent = Boolean(project.aiConsent?.granted);

  return (
    <section
      aria-label="Conversation"
      className="flex flex-col rounded-xl border border-border bg-surface shadow-[var(--shadow-desk-sm)] lg:h-full lg:min-h-0"
    >
      {/* Panel Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-semibold text-ink">
              Conversation
            </h2>
            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              {messages.length}
            </span>
          </div>
          <p className="text-xs text-ink-muted">
            Original text saved verbatim as source evidence.
          </p>
        </div>

        {hasConsent && messages.some((m) => m.sender === 'client') && (
          <Button
            variant="secondary"
            size="sm"
            loading={analyzing}
            disabled={analyzing || submittingMessage}
            onClick={onRunAnalysis}
          >
            <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Run analysis</span>
          </Button>
        )}
      </div>

      {/* Scrollable Middle: Consent Card + Analysis Progress + Chat Bubbles */}
      <div className="desk-scroll flex-1 space-y-3 overflow-y-auto px-4 py-3.5 sm:px-5 lg:min-h-0">
        {!hasConsent && (
          <div className="animate-panel-fade rounded-xl border border-accent/30 bg-accent-soft/80 p-3.5">
            <div className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-ink">
                  AI analysis consent required
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  No project text leaves this server until you confirm permission
                  to send client messages to the AI provider for requirement
                  extraction.
                </p>
                <div className="mt-3">
                  <Button
                    size="sm"
                    loading={consenting || analyzing}
                    disabled={consenting || analyzing}
                    onClick={onGrantConsent}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>I consent — Analyse messages</span>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        <AnalysisProgress active={analyzing} />

        {messages.length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="No messages yet"
            description="Paste the client's first request below to capture verbatim evidence and build the tailored checklist."
          />
        ) : (
          <div className="flex flex-col gap-3">
            {messages.map((msg, idx) => {
              const isClient = msg.sender === 'client';
              const isTarget = highlightTarget?.messageId === msg.id;
              const chMeta =
                CHANNEL_META[msg.channel || project.channel] || CHANNEL_META.manual;
              const ChIcon = chMeta.icon;

              return (
                <article
                  key={msg.id}
                  ref={(node) => {
                    if (node) messageRefs.current.set(msg.id, node);
                    else messageRefs.current.delete(msg.id);
                  }}
                  tabIndex={-1}
                  style={{ '--stagger-index': idx }}
                  className={`animate-desk-stagger flex flex-col max-w-[94%] rounded-2xl border p-3.5 transition-colors duration-150 ${
                    isClient ? 'self-start rounded-tl-sm' : 'self-end rounded-tr-sm'
                  } ${
                    isTarget
                      ? 'border-accent bg-accent-soft/45 ring-2 ring-accent/20'
                      : isClient
                        ? 'border-border bg-paper/90'
                        : 'border-border bg-surface-muted/75'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          isClient
                            ? 'border-accent/25 bg-accent-soft text-accent'
                            : 'border-border bg-surface text-ink-muted'
                        }`}
                      >
                        {isClient ? (
                          <User className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Wrench className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{isClient ? 'Client' : 'Developer'}</span>
                      </span>

                      <span
                        title={`Channel: ${chMeta.label}`}
                        className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-muted"
                      >
                        <ChIcon className="h-3 w-3" aria-hidden="true" />
                        <span>{chMeta.label}</span>
                      </span>
                    </div>

                    <time className="text-[11px] text-ink-muted">
                      {formatDateTime(msg.sentAt || msg.createdAt)}
                    </time>
                  </div>

                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                    <HighlightedText
                      text={msg.text}
                      highlightQuote={isTarget ? highlightTarget.quote : ''}
                      sweepKey={isTarget ? highlightTarget.sweepKey : 0}
                    />
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Pinned Footer Paste Box */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 rounded-b-xl border-t border-border bg-paper/70 px-4 py-3 sm:px-5"
        noValidate
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">Add message</span>
          <div
            role="radiogroup"
            aria-label="Message sender"
            className="inline-flex rounded-lg border border-border bg-surface p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={sender === 'client'}
              onClick={() => setSender('client')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sender === 'client'
                  ? 'bg-accent text-white'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Client
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={sender === 'developer'}
              onClick={() => setSender('developer')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sender === 'developer'
                  ? 'bg-ink text-white'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Developer
            </button>
          </div>
        </div>

        <div className="mt-2">
          <Textarea
            ref={composerRef}
            label="Paste message or client reply"
            rows={2}
            placeholder={
              sender === 'client'
                ? 'Paste exact client text here...'
                : 'Add an internal developer note (never treated as client evidence)...'
            }
            value={text}
            error={textError}
            onChange={(e) => {
              setText(e.target.value);
              if (textError) setTextError('');
            }}
          />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
            {!hasConsent && (
              <>
                <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                Saved without AI analysis until consent is granted.
              </>
            )}
            {hasConsent && project.paused && (
              <>Auto-analysis paused — message will be saved only.</>
            )}
          </span>

          <Button
            type="submit"
            size="sm"
            loading={submittingMessage}
            disabled={submittingMessage || analyzing}
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {sender === 'client' && hasConsent && !project.paused
                ? 'Save & analyse'
                : 'Save message'}
            </span>
          </Button>
        </div>
      </form>
    </section>
  );
}
