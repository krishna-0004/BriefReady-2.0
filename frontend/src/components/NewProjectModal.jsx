import { useEffect, useState } from 'react';
import { FileText, Mail, Send } from 'lucide-react';
import { projectsApi } from '../api/client';
import { Button } from './Button';
import { Input } from './Input';
import { Modal } from './Modal';
import { useToast } from './Toast';

const CHANNELS = [
  {
    id: 'manual',
    label: 'Manual paste',
    description: 'Paste messages & copy questions',
    icon: FileText,
  },
  {
    id: 'telegram',
    label: 'Telegram',
    description: 'Link client via bot invite',
    icon: Send,
  },
  {
    id: 'gmail',
    label: 'Gmail',
    description: 'Sync a client email thread',
    icon: Mail,
  },
];

export function NewProjectModal({ open, onClose, onCreated }) {
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [channel, setChannel] = useState('manual');
  const [formErrors, setFormErrors] = useState({});
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle('');
      setClientName('');
      setChannel('manual');
      setFormErrors({});
    }
  }, [open]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!title.trim()) errs.title = 'Project title is required';
    if (!clientName.trim()) errs.clientName = 'Client name is required';
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setCreating(true);
    try {
      const created = await projectsApi.create({
        title: title.trim(),
        clientName: clientName.trim(),
        channel,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('briefready:projects-changed'));
      }
      showToast({
        type: 'success',
        title: 'Project created',
        message: `${created.title} is ready.`,
      });
      onClose?.();
      onCreated?.(created);
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Could not create project',
        message: err.message,
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !creating && onClose?.()}
      title="New project"
      description="Set up an evidence desk workspace for a client engagement."
      footer={
        <>
          <Button variant="secondary" disabled={creating} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="create-project-form" loading={creating}>
            Create project
          </Button>
        </>
      }
    >
      <form
        id="create-project-form"
        onSubmit={handleCreate}
        className="space-y-4"
        noValidate
      >
        <Input
          label="Project title"
          placeholder="e.g. Bella Bistro Website"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={formErrors.title}
        />
        <Input
          label="Client name"
          placeholder="e.g. Marco Rossi"
          value={clientName}
          onChange={(e) => setClientName(e.target.value)}
          error={formErrors.clientName}
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">Intake channel</span>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Intake channel">
            {CHANNELS.map((ch) => {
              const Icon = ch.icon;
              const selected = channel === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setChannel(ch.id)}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
                    selected
                      ? 'border-accent bg-accent-soft/60 text-ink shadow-xs'
                      : 'border-border bg-paper/60 text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${selected ? 'text-accent' : 'text-ink-muted'}`}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-ink">{ch.label}</span>
                  <span className="text-[11px] leading-tight text-ink-muted">
                    {ch.description}
                  </span>
                </button>
              );
            })}
          </div>
          <label htmlFor="project-channel-select" className="sr-only">
            Intake channel fallback
          </label>
          <select
            id="project-channel-select"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            className="sr-only"
            tabIndex={-1}
          >
            <option value="manual">Manual paste</option>
            <option value="telegram">Telegram</option>
            <option value="gmail">Gmail</option>
          </select>
        </div>
      </form>
    </Modal>
  );
}
