// Settings. A left nav of sections, each a short, focused page.
import { useEffect, useState, type ReactNode } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';
import {
  AppearanceIcon,
  CloseIcon,
  InfoIcon,
  MoonIcon,
  PrivacyIcon,
  SparkleIcon,
  SunIcon,
  SystemThemeIcon,
  TerminalIcon,
  VerifiedIcon,
} from './icons';
import type { DriverId } from '../../../shared/driver';
import type { AppSettings, ThemePreference } from '../../../shared/appSettings';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../lib/useDeleteConfirmations';
import { AiSettings } from './settings/AiSettings';
import { PythonSetup } from './settings/PythonSetup';
import { Button } from './ui/Button';
import { SegmentedControl, Switch } from './ui/Field';
import { Section } from './ui/misc';
import { useToast } from './ui/Toast';
import ConfirmDialog from './ConfirmDialog';
import logoUrl from '../assets/logo.png';

export type SettingsSection = 'general' | 'ai' | 'safety' | 'python' | 'privacy' | 'about';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
  shareSchemaWithAi: boolean;
  onSetShareSchemaWithAi: (share: boolean) => void;
  // The bound notebook connection's driver, so Python setup can check its
  // database client too.
  activeConnectionDriver: DriverId | null;
  initialSection?: SettingsSection;
}

const SECTIONS: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: 'general', label: 'General', icon: <AppearanceIcon className="ico-sm" /> },
  { id: 'ai', label: 'AI provider', icon: <SparkleIcon className="ico-sm" /> },
  { id: 'safety', label: 'Safety', icon: <VerifiedIcon className="ico-sm" /> },
  { id: 'python', label: 'Python', icon: <TerminalIcon className="ico-sm" /> },
  { id: 'privacy', label: 'Privacy', icon: <PrivacyIcon className="ico-sm" /> },
  { id: 'about', label: 'About', icon: <InfoIcon className="ico-sm" /> },
];

const CONFIRMATION_ROWS: { type: DeleteConfirmationType; label: string }[] = [
  { type: 'connection', label: 'Ask before deleting a connection' },
  { type: 'chat', label: 'Ask before deleting a chat' },
  { type: 'saved-query', label: 'Ask before deleting a saved query' },
];

function SettingsModal({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
  shareSchemaWithAi,
  onSetShareSchemaWithAi,
  activeConnectionDriver,
  initialSection,
}: SettingsModalProps) {
  const toast = useToast();
  const [section, setSection] = useState<SettingsSection>('general');
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [info, setInfo] = useState<{ version: string; platform: string; electron: string } | null>(null);

  useEffect(() => {
    if (isOpen && initialSection) setSection(initialSection);
  }, [isOpen, initialSection]);

  useEffect(() => {
    if (isOpen && !info) window.api.app.getInfo().then(setInfo).catch(() => {});
  }, [isOpen, info]);

  const wipe = async () => {
    setConfirmWipe(false);
    await window.api.app.deleteAllData();
    toast.success('All local data deleted.');
    // Every in-memory list in the renderer is now stale; start clean.
    window.location.reload();
  };

  return (
    <>
      <RadixDialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/50 animate-[fade-in_120ms_ease-out]" />
          <RadixDialog.Content
            className="fixed left-1/2 top-1/2 z-50 flex h-[560px] max-h-[calc(100vh-48px)] w-[760px] max-w-[calc(100vw-32px)]
              -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl border border-border bg-bg-elevated
              shadow-[var(--shadow-dialog)] outline-none animate-[dialog-in_140ms_ease-out]"
          >
            <nav className="flex w-[184px] shrink-0 flex-col gap-0.5 border-r border-border-sub bg-bg p-2">
              <RadixDialog.Title className="m-0 px-2.5 pt-2 pb-3 text-base font-semibold">Settings</RadixDialog.Title>
              <RadixDialog.Description className="sr-only">App preferences</RadixDialog.Description>
              {SECTIONS.map(({ id, label, icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-current={section === id ? 'page' : undefined}
                  onClick={() => setSection(id)}
                  className={`flex items-center gap-2 rounded-md border-0 px-2.5 py-1.5 text-left text-sm cursor-pointer transition-colors
                    ${section === id ? 'bg-surface-hi text-text' : 'bg-transparent text-text-dim hover:bg-surface hover:text-text'}`}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </nav>

            <div className="relative flex min-w-0 flex-1 flex-col">
              <RadixDialog.Close
                aria-label="Close settings"
                className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-md border-0 bg-transparent text-text-faint hover:bg-surface hover:text-text cursor-pointer"
              >
                <CloseIcon className="ico-sm" />
              </RadixDialog.Close>
              <div className="flex-1 overflow-y-auto px-7 pt-6 pb-8">
                <h3 className="m-0 mb-5 text-lg font-semibold">{SECTIONS.find((s) => s.id === section)?.label}</h3>

                {section === 'general' && (
                  <div className="flex flex-col gap-7">
                    <Section title="Theme" description="Match system follows your OS light/dark setting.">
                      <div>
                        <SegmentedControl<ThemePreference>
                          ariaLabel="Theme"
                          value={settings.theme}
                          onChange={(theme) => onUpdateSettings({ theme })}
                          options={[
                            { value: 'system', label: 'Match system', icon: <SystemThemeIcon className="ico-sm" /> },
                            { value: 'light', label: 'Light', icon: <SunIcon className="ico-sm" /> },
                            { value: 'dark', label: 'Dark', icon: <MoonIcon className="ico-sm" /> },
                          ]}
                        />
                      </div>
                    </Section>
                    <Section title="Confirmations">
                      <div className="flex flex-col gap-3">
                        {CONFIRMATION_ROWS.map(({ type, label }) => (
                          <Switch
                            key={type}
                            label={label}
                            checked={!suppressedDeleteConfirmations[type]}
                            onChange={(checked) => onSetDeleteConfirmationSuppressed(type, !checked)}
                          />
                        ))}
                      </div>
                    </Section>
                  </div>
                )}

                {section === 'ai' && <AiSettings />}

                {section === 'safety' && (
                  <div className="flex flex-col gap-7">
                    <Section
                      title="What the AI can run"
                      description="The AI never changes your data on its own. Any statement that could write (INSERT, UPDATE, DELETE, DDL, procedure calls) always waits for you to approve it."
                    >
                      <Switch
                        label="Auto-run read-only queries in safety notebooks"
                        description="Verified read-only SELECTs run without a click, inside a read-only transaction where the database supports one. Turn off to approve every statement."
                        checked={settings.autoRunReadOnly}
                        onChange={(autoRunReadOnly) => onUpdateSettings({ autoRunReadOnly })}
                      />
                    </Section>
                    <Section
                      title="Chat panel"
                      description="Queries proposed in the SQL editor's chat always wait for you to run them."
                    >
                      <p className="m-0 text-xs text-text-faint">No setting needed: every proposal there is manual.</p>
                    </Section>
                  </div>
                )}

                {section === 'python' && (
                  <Section title="Python notebooks" description="Requirements for running Python cells.">
                    <PythonSetup driver={activeConnectionDriver} />
                  </Section>
                )}

                {section === 'privacy' && (
                  <div className="flex flex-col gap-7">
                    <Section title="Where your data goes">
                      <ul className="m-0 flex list-disc flex-col gap-1.5 pl-4 text-sm leading-relaxed text-text-dim">
                        <li>No telemetry, analytics or crash reporting. Waypoint has no server.</li>
                        <li>Network traffic goes only to your databases and the AI provider you chose.</li>
                        <li>
                          The AI receives your messages, your database schema (table and column names), and the results
                          of queries you run with it, so it can answer.
                        </li>
                        <li>
                          Saved connections and API keys are encrypted with your OS keychain. Chats and notebooks are
                          stored on this computer only.
                        </li>
                      </ul>
                    </Section>
                    <Section
                      title="Schema sharing"
                      description="Turn off to stop sending table and column names to the AI. Answers will be much less accurate."
                    >
                      <Switch
                        label="Share the database schema with the AI"
                        checked={shareSchemaWithAi}
                        onChange={onSetShareSchemaWithAi}
                      />
                    </Section>
                    <Section
                      title="Delete all local data"
                      description="Removes every saved connection, API key, chat, notebook, saved query and preference from this computer. This can't be undone."
                    >
                      <div>
                        <Button variant="danger" onClick={() => setConfirmWipe(true)}>
                          Delete all local data…
                        </Button>
                      </div>
                    </Section>
                  </div>
                )}

                {section === 'about' && (
                  <div className="flex flex-col gap-4 text-sm text-text-dim">
                    <div className="flex items-center gap-3">
                      <img src={logoUrl} alt="" className="h-10 w-10 shrink-0" draggable={false} />
                      <div>
                        <div className="text-base font-semibold text-text">Waypoint</div>
                        <div className="text-xs text-text-faint">
                          Version {info?.version ?? '…'} · Electron {info?.electron ?? '…'}
                        </div>
                      </div>
                    </div>
                    <p className="m-0 leading-relaxed">
                      An AI-assisted desktop database client. Open source under the GNU AGPL-3.0 license.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </RadixDialog.Root>

      <ConfirmDialog
        open={confirmWipe}
        allowDontAskAgain={false}
        title="Delete all local data?"
        message="Every saved connection, API key, chat, notebook and saved query on this computer will be permanently removed."
        confirmLabel="Delete everything"
        onConfirm={() => void wipe()}
        onCancel={() => setConfirmWipe(false)}
      />
    </>
  );
}

export default SettingsModal;
