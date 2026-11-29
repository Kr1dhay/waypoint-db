// Settings → AI: pick a provider, paste a key, choose a model.
//
// The key goes to main once and never comes back: main encrypts it with the OS
// keychain and only ever reports "a key ending in abcd is saved". Saving
// verifies the key against the provider first (a free model-list call), so a
// typo shows up here instead of as a failed chat later.
import { useEffect, useMemo, useState } from 'react';
import {
  AI_MODEL_CATALOG,
  AI_PROVIDER_IDS,
  AI_PROVIDER_KEY_PLACEHOLDER,
  AI_PROVIDER_KEY_URL,
  AI_PROVIDER_LABEL,
  type AiModelOption,
  type AiProviderId,
  type AiSettingsView,
} from '../../../../shared/aiModels';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { Badge, Section } from '../ui/misc';
import { CheckIcon, ExternalLinkIcon, KeyIcon, RefreshIcon, WarningIcon } from '../icons';
import { useToast } from '../ui/Toast';
import { cleanIpcError } from '../../lib/errors';

const CUSTOM = '__custom__';

const PROVIDER_BLURB: Record<AiProviderId, string> = {
  anthropic: 'Claude models, direct from Anthropic.',
  openai: 'GPT models, direct from OpenAI.',
  google: 'Gemini models via Google AI Studio.',
  openrouter: 'One key for hundreds of models from many providers.',
};

export function AiSettings() {
  const toast = useToast();
  const [view, setView] = useState<AiSettingsView | null>(null);
  const [selected, setSelected] = useState<AiProviderId>('anthropic');
  const [draftKey, setDraftKey] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'models' | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [offerSaveAnyway, setOfferSaveAnyway] = useState(false);
  const [remoteModels, setRemoteModels] = useState<Partial<Record<AiProviderId, AiModelOption[]>>>({});
  const [customModel, setCustomModel] = useState('');
  const [showCustom, setShowCustom] = useState(false);

  useEffect(() => {
    let cancelled = false;
    window.api.ai
      .getSettings()
      .then((v) => {
        if (cancelled) return;
        setView(v);
        setSelected(v.provider);
      })
      .catch(() => {});
    const off = window.api.ai.onSettingsChanged(setView);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Reset the per-provider form when switching tabs.
  useEffect(() => {
    setDraftKey('');
    setReplacing(false);
    setKeyError(null);
    setOfferSaveAnyway(false);
    setShowCustom(false);
  }, [selected]);

  const models = useMemo(() => {
    const curated = AI_MODEL_CATALOG.filter((m) => m.providerId === selected);
    const remote = remoteModels[selected] ?? [];
    const seen = new Set(curated.map((m) => m.modelId));
    return [...curated, ...remote.filter((m) => !seen.has(m.modelId))];
  }, [selected, remoteModels]);

  if (!view) return <p className="text-xs text-text-faint">Loading…</p>;

  const status = view.keys[selected];
  const currentModel = view.models[selected];
  const isActive = view.provider === selected;
  const modelInList = models.some((m) => m.modelId === currentModel);

  const saveKey = async (skipTest = false) => {
    const key = draftKey.trim();
    if (!key) return;
    setKeyError(null);
    setOfferSaveAnyway(false);
    setBusy('save');
    try {
      if (!skipTest) {
        const result = await window.api.ai.testKey(selected, key);
        if (!result.ok) {
          setKeyError(result.message);
          // A network failure isn't proof the key is wrong.
          setOfferSaveAnyway(!/rejected/i.test(result.message));
          return;
        }
      }
      let next = await window.api.ai.setKey(selected, key);
      // The first key anyone saves becomes the active provider automatically.
      if (!next.keys[next.provider].hasKey) next = await window.api.ai.setProvider(selected);
      setView(next);
      setDraftKey('');
      setReplacing(false);
      toast.success(`${AI_PROVIDER_LABEL[selected]} key saved.`);
    } catch (e) {
      setKeyError(cleanIpcError(e));
    } finally {
      setBusy(null);
    }
  };

  const testSaved = async () => {
    setBusy('test');
    setKeyError(null);
    try {
      const result = await window.api.ai.testKey(selected);
      if (result.ok) toast.success(`${AI_PROVIDER_LABEL[selected]} key works.`);
      else setKeyError(result.message);
    } finally {
      setBusy(null);
    }
  };

  const removeKey = async () => {
    setView(await window.api.ai.clearKey(selected));
    toast.show(`${AI_PROVIDER_LABEL[selected]} key removed.`);
  };

  const loadModels = async () => {
    setBusy('models');
    try {
      const result = await window.api.ai.listModels(selected);
      if (result.ok) {
        setRemoteModels((prev) => ({ ...prev, [selected]: result.models }));
        toast.success(`Loaded ${result.models.length} models.`);
      } else {
        toast.error(result.message);
      }
    } finally {
      setBusy(null);
    }
  };

  const chooseModel = async (modelId: string) => {
    if (modelId === CUSTOM) {
      setShowCustom(true);
      setCustomModel(modelInList ? '' : currentModel);
      return;
    }
    setShowCustom(false);
    const option = models.find((m) => m.modelId === modelId);
    setView(await window.api.ai.setModel(selected, modelId, option?.contextWindow));
  };

  const saveCustomModel = async () => {
    const id = customModel.trim();
    if (!id) return;
    setView(await window.api.ai.setModel(selected, id));
    setShowCustom(false);
  };

  return (
    <div className="flex flex-col gap-6">
      <Section
        title="Provider"
        description="Requests go straight from this computer to the provider you pick. Nothing passes through any other server."
      >
        <div role="radiogroup" aria-label="AI provider" className="grid grid-cols-2 gap-2">
          {AI_PROVIDER_IDS.map((id) => {
            const active = view.provider === id;
            const chosen = selected === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={chosen}
                onClick={() => setSelected(id)}
                className={`flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left cursor-pointer transition-colors
                  ${chosen ? 'border-accent bg-accent/8' : 'border-border bg-bg-inset hover:border-surface-hi'}`}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="text-sm font-medium text-text">{AI_PROVIDER_LABEL[id]}</span>
                  <span className="ml-auto">
                    {active ? (
                      <Badge tone="accent">In use</Badge>
                    ) : view.keys[id].hasKey ? (
                      <Badge tone="neutral">Key saved</Badge>
                    ) : null}
                  </span>
                </span>
                <span className="text-xs text-text-faint leading-snug">{PROVIDER_BLURB[id]}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section
        title={`${AI_PROVIDER_LABEL[selected]} API key`}
        aside={
          <button
            type="button"
            onClick={() => void window.api.app.openExternal(AI_PROVIDER_KEY_URL[selected])}
            className="inline-flex items-center gap-1 text-xs text-accent hover:underline cursor-pointer bg-transparent border-0 p-0"
          >
            Get a key <ExternalLinkIcon className="ico-sm w-3 h-3" />
          </button>
        }
      >
        {status.hasKey && !replacing ? (
          <div className="flex items-center gap-2 rounded-md border border-border bg-bg-inset px-3 h-9">
            <KeyIcon className="ico-sm text-ok" />
            <span className="text-sm text-text">
              Saved key ending in <span className="font-mono text-xs">{status.keyHint}</span>
            </span>
            <span className="ml-auto flex gap-1.5">
              <Button size="sm" variant="ghost" loading={busy === 'test'} onClick={() => void testSaved()}>
                Test
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReplacing(true)}>
                Replace
              </Button>
              <Button size="sm" variant="ghost" className="hover:!text-err" onClick={() => void removeKey()}>
                Remove
              </Button>
            </span>
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void saveKey();
            }}
          >
            <div className="flex-1">
              <Input
                type="password"
                mono
                autoFocus={replacing}
                autoComplete="off"
                spellCheck={false}
                placeholder={AI_PROVIDER_KEY_PLACEHOLDER[selected]}
                value={draftKey}
                onChange={(e) => {
                  setDraftKey(e.target.value);
                  setKeyError(null);
                }}
                aria-label={`${AI_PROVIDER_LABEL[selected]} API key`}
              />
            </div>
            <Button type="submit" variant="primary" disabled={!draftKey.trim()} loading={busy === 'save'}>
              Save key
            </Button>
            {replacing && (
              <Button variant="ghost" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            )}
          </form>
        )}
        {keyError && (
          <p className="m-0 flex items-start gap-1.5 text-xs text-err leading-snug">
            <WarningIcon className="ico-sm mt-px shrink-0" />
            <span>
              {keyError}
              {offerSaveAnyway && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="text-accent hover:underline cursor-pointer bg-transparent border-0 p-0"
                    onClick={() => void saveKey(true)}
                  >
                    Save anyway
                  </button>
                </>
              )}
            </span>
          </p>
        )}
        {!view.encryptionAvailable && (
          <p className="m-0 flex items-start gap-1.5 rounded-md border border-warn/35 bg-warn/8 px-2.5 py-2 text-xs text-warn leading-snug">
            <WarningIcon className="ico-sm mt-px shrink-0" />
            This system has no keychain available, so keys are saved unencrypted (readable only by your user account).
          </p>
        )}
      </Section>

      <Section
        title="Model"
        aside={
          <Button
            size="sm"
            variant="ghost"
            icon={<RefreshIcon className="ico-sm" />}
            loading={busy === 'models'}
            disabled={!status.hasKey && selected !== 'openrouter'}
            onClick={() => void loadModels()}
          >
            Load available models
          </Button>
        }
      >
        <Field hint="The agent relies on tool calling, so pick a capable, recent model.">
          <Select
            aria-label="Model"
            value={showCustom || !modelInList ? CUSTOM : currentModel}
            onChange={(e) => void chooseModel(e.target.value)}
          >
            {models.map((m) => (
              <option key={m.modelId} value={m.modelId}>
                {m.label === m.modelId ? m.modelId : `${m.label} · ${m.modelId}`}
              </option>
            ))}
            <option value={CUSTOM}>{modelInList ? 'Custom model id…' : `Custom: ${currentModel}`}</option>
          </Select>
        </Field>
        {showCustom && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void saveCustomModel();
            }}
          >
            <div className="flex-1">
              <Input
                mono
                autoFocus
                placeholder={selected === 'openrouter' ? 'vendor/model-name' : 'model-id'}
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                aria-label="Custom model id"
              />
            </div>
            <Button type="submit" disabled={!customModel.trim()}>
              Use model
            </Button>
          </form>
        )}
      </Section>

      {!isActive && (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-bg-inset px-3 py-2.5">
          <p className="m-0 flex-1 text-xs text-text-dim">
            {AI_PROVIDER_LABEL[view.provider]} is answering questions right now.
          </p>
          <Button
            variant="primary"
            size="sm"
            disabled={!status.hasKey}
            icon={<CheckIcon className="ico-sm" />}
            onClick={async () => setView(await window.api.ai.setProvider(selected))}
          >
            Use {AI_PROVIDER_LABEL[selected]}
          </Button>
        </div>
      )}
    </div>
  );
}
