import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import type { AppSection } from '../types/finance';

type AiProviderType = 'gemini' | 'ollama';

interface PublicAiSettings {
  provider: AiProviderType;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  hasEnvGeminiKey: boolean;
}

interface PendingAiAction {
  type: string;
  collection?: string;
  id?: string;
  data?: Record<string, unknown>;
  section?: string;
  label?: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  executedActions?: string[];
  pendingActions?: PendingAiAction[];
  actionErrors?: string[];
}

const SECTION_PROMPTS: Record<AppSection, string[]> = {
  dashboard: [
    'Geef een volledige analyse van mijn financiële gezondheid.',
    'Hoe lang houdt mijn huidige noodbuffer stand?',
  ],
  inkomsten: [
    'Analyseer mijn inkomstenbronnen en spaarquote.',
    'Hoe afhankelijk ben ik van één inkomstenbron?',
  ],
  vastgoed: [
    'Is mijn vastgoed rendabel of zou verkopen en beleggen beter zijn?',
    'Welk aankoopbudget voor een woning is realistisch met mijn cijfers?',
  ],
  sparen: [
    'Beoordeel de spreiding en het risico van mijn spaar- en beleggingsproducten.',
    'Hoeveel koopkracht verlies ik op spaargeld door inflatie?',
  ],
  uitgaven: [
    'Waar zitten de grootste vaste kosten en mogelijke besparingen?',
    'Wat is mijn minimale maandelijkse leefkost?',
  ],
  autos: [
    'Wat kosten mijn voertuigen gemiddeld per maand?',
    'Heeft een overstap naar elektrisch financieel zin?',
  ],
  analyse: [
    'Welke Monte Carlo-parameters passen het best bij mijn huidige portefeuille?',
    'Kan ik binnen 2 jaar een huis kopen zonder mijn buffer in gevaar te brengen?',
  ],
  import: [
    'Welke gegevens ontbreken er nog voor een complete vermogensanalyse?',
    'Controleer of mijn huidige cijfers logisch en volledig zijn.',
  ],
};

export function AiAssistantDrawer({
  activeSection,
  onNavigate,
  externalOpen,
  onExternalOpenChange,
  externalPrompt,
  onExternalPromptHandled,
}: {
  activeSection: AppSection;
  onNavigate?: (section: AppSection) => void;
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  externalPrompt?: string | null;
  onExternalPromptHandled?: () => void;
}) {
  const { authMode, showToast, refreshWorkspace } = useFinance();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onExternalOpenChange?.(next);
  };
  const [showSettings, setShowSettings] = useState(false);

  const [settings, setSettings] = useState<PublicAiSettings>({
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    baseUrl: 'http://127.0.0.1:11434',
    hasApiKey: false,
    hasEnvGeminiKey: false,
  });
  const [formProvider, setFormProvider] = useState<AiProviderType>('gemini');
  const [formModel, setFormModel] = useState('gemini-2.5-flash');
  const [formApiKey, setFormApiKey] = useState('');
  const [formBaseUrl, setFormBaseUrl] = useState('http://127.0.0.1:11434');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || authMode !== 'standalone') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai/settings', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json()) as PublicAiSettings;
        if (cancelled) return;
        setSettings(data);
        setFormProvider(data.provider);
        setFormModel(data.model);
        setFormBaseUrl(data.baseUrl);
      } catch {
        // ignore load errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, authMode]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (!open || !externalPrompt) return;
    if (externalPrompt.trim().length > 0) {
      void sendMessage(externalPrompt);
    } else {
      setShowSettings(true);
    }
    onExternalPromptHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, externalPrompt]);

  const handleSaveSettings = async (e: React.FormEvent, clearKey = false) => {
    e.preventDefault();
    setSettingsError(null);
    setSavingSettings(true);
    try {
      const res = await fetch('/api/ai/settings', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: formProvider,
          model: formModel,
          baseUrl: formBaseUrl,
          apiKey: formApiKey,
          clearApiKey: clearKey,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as PublicAiSettings & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Kon AI-instellingen niet opslaan.');
      }
      setSettings(data);
      setFormApiKey('');
      setShowSettings(false);
      showToast('AI-instellingen opgeslagen');
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : 'Kon AI-instellingen niet opslaan.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setChatError(null);

    const nextMessages: ChatMessage[] = [...messages, { role: 'user', content: trimmed }];
    setMessages(nextMessages);
    setInput('');
    setSending(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextMessages,
          activeSection,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        error?: string;
        executedActions?: string[];
        pendingActions?: PendingAiAction[];
        actionErrors?: string[];
        workspaceChanged?: boolean;
        navigateTo?: string;
      };
      if (!res.ok || !data.reply) {
        throw new Error(data.error || 'Kon geen antwoord van de AI ontvangen.');
      }
      if (data.workspaceChanged) {
        await refreshWorkspace?.();
      }
      if (data.navigateTo && onNavigate) {
        onNavigate(data.navigateTo as AppSection);
      }
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.reply!,
          executedActions: data.executedActions,
          pendingActions: data.pendingActions,
          actionErrors: data.actionErrors,
        },
      ]);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Er trad een fout op bij de AI-aanvraag.',
      );
    } finally {
      setSending(false);
    }
  };

  const executePendingAction = async (msgIdx: number, actionIdx: number, action: PendingAiAction) => {
    setChatError(null);
    try {
      const res = await fetch('/api/ai/execute', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        label?: string;
        workspaceChanged?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Kon actie niet uitvoeren.');
      }
      if (data.workspaceChanged) {
        await refreshWorkspace?.();
      }
      setMessages((prev) =>
        prev.map((m, i) => {
          if (i !== msgIdx) return m;
          const remaining = (m.pendingActions || []).filter((_, j) => j !== actionIdx);
          const done = [...(m.executedActions || []), data.label || action.label || action.type];
          return { ...m, pendingActions: remaining, executedActions: done };
        }),
      );
      showToast(data.label || 'Actie uitgevoerd');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Kon actie niet uitvoeren.');
    }
  };

  const isConfigured =
    settings.provider === 'ollama' || settings.hasApiKey || settings.hasEnvGeminiKey;

  return (
    <>
      {/* Floating trigger button */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-slate-900 text-white text-xs font-semibold shadow-lg hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-indigo-300" />
          <span>AI Adviseur</span>
        </button>
      )}

      {/* Slide-over drawer */}
      {open && (
        <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-slate-200 shadow-2xl flex flex-col">
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
                <Bot className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">AI Financieel Adviseur</div>
                <div className="text-[11px] text-slate-500">
                  {settings.provider === 'ollama' ? 'Ollama' : 'Gemini'} • {settings.model}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  title="Gesprek wissen"
                  onClick={() => {
                    setMessages([]);
                    setChatError(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                title="AI-instellingen"
                onClick={() => setShowSettings((s) => !s)}
                className={`p-1.5 rounded-lg ${
                  showSettings
                    ? 'bg-indigo-100 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Sluiten"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {authMode !== 'standalone' ? (
            <div className="p-5 text-xs text-slate-600 space-y-2">
              <p className="font-semibold text-slate-900">
                Beschikbaar in de lokale Docker / Standalone-omgeving
              </p>
              <p>
                De AI-adviseur draait via uw eigen backend-proxy zodat API-sleutels en
                financiële gegevens veilig op uw server blijven. Meld aan via de lokale
                Docker-omgeving om Gemini of Ollama te koppelen.
              </p>
            </div>
          ) : showSettings ? (
            <form onSubmit={(e) => handleSaveSettings(e, false)} className="p-4 space-y-4 overflow-y-auto flex-1">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">AI-provider instellen</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Uw API-sleutel wordt uitsluitend opgeslagen in uw eigen beveiligde database en
                  nooit teruggestuurd naar de browser.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Provider</label>
                <select
                  value={formProvider}
                  onChange={(e) => {
                    const next = e.target.value as AiProviderType;
                    setFormProvider(next);
                    setFormModel(next === 'ollama' ? 'llama3.2' : 'gemini-2.5-flash');
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="gemini">Google Gemini (API-sleutel)</option>
                  <option value="ollama">Lokale Ollama (100% privé)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
                <input
                  type="text"
                  value={formModel}
                  onChange={(e) => setFormModel(e.target.value)}
                  placeholder={formProvider === 'ollama' ? 'bijv. llama3.2' : 'bijv. gemini-2.5-flash'}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              {formProvider === 'gemini' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Gemini API-sleutel
                  </label>
                  <input
                    type="password"
                    value={formApiKey}
                    onChange={(e) => setFormApiKey(e.target.value)}
                    placeholder={
                      settings.hasApiKey
                        ? '•••••••••••• (reeds ingesteld — laat leeg om te behouden)'
                        : settings.hasEnvGeminiKey
                          ? 'Server GEMINI_API_KEY actief (optioneel overschrijven)'
                          : 'Plak uw Gemini API-sleutel'
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  {settings.hasApiKey && (
                    <button
                      type="button"
                      onClick={(e) => handleSaveSettings(e, true)}
                      className="mt-1.5 text-[11px] text-red-600 hover:underline"
                    >
                      Opgeslagen sleutel verwijderen
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ollama server-URL
                  </label>
                  <input
                    type="url"
                    value={formBaseUrl}
                    onChange={(e) => setFormBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              {settingsError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {settingsError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg"
                >
                  Annuleren
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  {savingSettings ? 'Opslaan...' : 'Instellingen opslaan'}
                </button>
              </div>
            </form>
          ) : (
            <>
              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {!isConfigured && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5">
                    <p className="font-semibold">Koppel eerst een AI-provider</p>
                    <p>
                      Stel een Gemini API-sleutel of lokale Ollama-URL in via de instellingen om
                      vragen te stellen over uw financiën.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowSettings(true)}
                      className="px-2.5 py-1 bg-amber-600 text-white rounded-md font-medium"
                    >
                      Open AI-instellingen
                    </button>
                  </div>
                )}

                {messages.length === 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs text-slate-500">
                      Stel een vraag over uw huidige pagina (<strong>{activeSection}</strong>) of
                      kies een snelle analyse:
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {(SECTION_PROMPTS[activeSection] || SECTION_PROMPTS.dashboard).map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => sendMessage(prompt)}
                          className="text-left px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-xs text-slate-800 transition-colors cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'} gap-1.5`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-800 border border-slate-200'
                      }`}
                    >
                      {m.content}
                    </div>
                    {m.executedActions && m.executedActions.length > 0 && (
                      <div className="max-w-[85%] flex flex-wrap gap-1">
                        {m.executedActions.map((lbl, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            {lbl}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.pendingActions && m.pendingActions.length > 0 && (
                      <div className="max-w-[85%] space-y-1.5 w-full">
                        {m.pendingActions.map((act, aIdx) => (
                          <div
                            key={aIdx}
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950"
                          >
                            <span className="inline-flex items-center gap-1 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              {act.label || act.type}
                            </span>
                            <button
                              type="button"
                              onClick={() => void executePendingAction(idx, aIdx, act)}
                              className="px-2 py-1 rounded bg-red-600 text-white font-semibold hover:bg-red-700 shrink-0"
                            >
                              Bevestig
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {m.actionErrors && m.actionErrors.length > 0 && (
                      <div className="max-w-[85%] text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-1">
                        {m.actionErrors.join(' • ')}
                      </div>
                    )}
                  </div>
                ))}

                {sending && (
                  <div className="flex justify-start">
                    <div className="px-3.5 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-500">
                      Analyseert uw cijfers...
                    </div>
                  </div>
                )}

                {chatError && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {chatError}
                  </div>
                )}
                <div ref={endRef} />
              </div>

              {/* Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage(input);
                }}
                className="p-3 border-t border-slate-200 flex items-center gap-2 bg-white"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Vraag iets over uw vermogen, huis kopen, spaarquote..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="p-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
              <div className="px-3 pb-2.5 text-[10px] text-slate-500 bg-white">
                Let op: De AI kan fouten maken en geeft geen officieel financieel, fiscaal of
                juridisch advies.
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
