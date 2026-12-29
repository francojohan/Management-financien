import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  AI_DISCLAIMER,
  executeAiActionForCurrentMode,
  fetchAiStatus,
  sendAiChatRequest,
  type AiAction,
  type AiChatMessage,
  type PublicAiStatus,
} from '../lib/aiClient';
import type { AppSection } from '../types/finance';

interface ChatMessage extends AiChatMessage {
  executedActions?: string[];
  pendingActions?: AiAction[];
  actionErrors?: string[];
}

const SECTION_PROMPTS: Record<AppSection, string[]> = {
  dashboard: [
    'Geef een korte financiële gezondheidscheck van mijn vermogen en cashflow.',
    'Waar zitten mijn grootste besparingskansen dit jaar?',
    'Bereken mijn gemiddelde maandelijkse spaarquote.',
  ],
  inkomsten: [
    'Analyseer de stabiliteit en spreiding van mijn inkomstenbronnen.',
    'Voeg een nieuwe inkomst toe van €150 vandaag als diverse inkomsten.',
    'Hoeveel procent van mijn inkomsten komt uit vastgoed versus loon?',
  ],
  vastgoed: [
    'Bereken het bruto huurrendement van mijn verhuurde woning(en).',
    'Welke verhouding heeft mijn vastgoed ten opzichte van mijn totaal vermogen?',
    'Zijn mijn maandelijkse hypotheeklasten gezond ten opzichte van mijn inkomen?',
  ],
  sparen: [
    'Hoeveel spaarbuffer heb ik in maanden aan vaste uitgaven?',
    'Welke spaarproducten renderen het minst en verdienen aandacht?',
    'Is mijn spreiding tussen spaarboekjes en beleggingen evenwichtig?',
  ],
  beleggen: [
    'Analyseer mijn beleggingsportefeuille op concentratierisico, kosten (TER) en spreiding.',
    'Hoe verhoudt mijn verwachte CAGR zich tot mijn risico (volatiliteit)?',
    'Welke Belgische aandachtspunten (TOB, RV op dividenden, ETF-keuze) gelden voor mijn posities?',
  ],
  uitgaven: [
    'Welke 3 uitgavencategorieën wegen het zwaarst op mijn budget?',
    'Boek een nieuwe uitgave van €45 voor onderhoud vandaag.',
    'Zie je ongewone pieken in mijn vaste uitgaven?',
  ],
  autos: [
    'Wat kost mijn wagenpark mij maandelijks aan brandstof en vaste kosten?',
    'Bereken mijn gemiddeld verbruik per 100 km op basis van de tankbeurten.',
    'Hoeveel geef ik per gereden kilometer uit?',
  ],
  import: [
    'Welke gegevens ontbreken nog in mijn overzicht voor een volledige analyse?',
    'Geef een samenvatting van het aantal geboekte transacties per module.',
  ],
  admin: [
    'Geef een korte gezondheidscheck van mijn volledige vermogen.',
    'Welke back-up- en beveiligingstips gelden voor mijn gegevens?',
  ],
};

interface AiAssistantDrawerProps {
  activeSection: AppSection;
  onNavigate?: (section: AppSection) => void;
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  externalPrompt?: string | null;
  onExternalPromptHandled?: () => void;
}

export function AiAssistantDrawer({
  activeSection,
  onNavigate,
  externalOpen,
  onExternalOpenChange,
  externalPrompt,
  onExternalPromptHandled,
}: AiAssistantDrawerProps) {
  const finance = useFinance();
  const { authMode, refreshWorkspace, showToast } = finance;

  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen !== undefined ? externalOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      setInternalOpen(next);
      onExternalOpenChange?.(next);
    },
    [onExternalOpenChange],
  );

  const [aiStatus, setAiStatus] = useState<PublicAiStatus | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [executingKey, setExecutingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || aiStatus) return;
    fetchAiStatus()
      .then((status) => setAiStatus(status))
      .catch(() => {
        // Status badge is informational; chat errors will surface clearly on submit.
      });
  }, [open, aiStatus]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;
      setError(null);
      const nextMessages: ChatMessage[] = [...messages, { role: 'user', content: trimmed }];
      setMessages(nextMessages);
      setInput('');
      setSending(true);

      try {
        const apiMessages: AiChatMessage[] = nextMessages.map((m) => ({
          role: m.role,
          content: m.content,
        }));
        const data = await sendAiChatRequest(finance, apiMessages, activeSection);

        setAiStatus({
          provider: data.provider,
          model: data.model,
          configured: true,
        });

        const executedActions: string[] = Array.isArray(data.executedActions)
          ? [...data.executedActions]
          : [];
        const pendingActions: AiAction[] = Array.isArray(data.pendingActions)
          ? [...data.pendingActions]
          : [];
        const actionErrors: string[] = Array.isArray(data.actionErrors)
          ? [...data.actionErrors]
          : [];

        let navigatedTarget: AppSection | undefined = data.navigateTo as AppSection | undefined;

        // In Firebase mode, execute safe actions client-side via Firestore and queue deletes for confirmation
        if (authMode === 'firebase' && Array.isArray(data.clientActions) && data.clientActions.length > 0) {
          for (const action of data.clientActions) {
            if (action.type === 'delete_item') {
              pendingActions.push(action);
              continue;
            }
            try {
              const exec = await executeAiActionForCurrentMode(finance, action, onNavigate);
              executedActions.push(exec.label);
              if (exec.navigateTo) navigatedTarget = exec.navigateTo;
            } catch (actErr) {
              actionErrors.push(actErr instanceof Error ? actErr.message : 'Actie mislukt.');
            }
          }
        }

        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: data.reply,
            executedActions,
            pendingActions,
            actionErrors,
          },
        ]);

        if (authMode === 'standalone' && data.workspaceChanged) {
          await refreshWorkspace();
        }
        if (executedActions.length > 0) {
          showToast(`AI voerde ${executedActions.length} actie(s) uit.`);
        }
        if (navigatedTarget && onNavigate && authMode === 'standalone') {
          onNavigate(navigatedTarget);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'AI-aanvraag mislukt.');
      } finally {
        setSending(false);
      }
    },
    [sending, messages, finance, activeSection, authMode, onNavigate, refreshWorkspace, showToast],
  );

  // Triggered by AiContextInsightCard "Vraag door"
  useEffect(() => {
    if (open && externalPrompt && !sending) {
      const p = externalPrompt;
      onExternalPromptHandled?.();
      void sendMessage(p);
    }
  }, [open, externalPrompt, sending, onExternalPromptHandled, sendMessage]);

  const handleConfirmPendingAction = async (
    msgIndex: number,
    actionIndex: number,
    action: AiAction,
  ) => {
    const key = `${msgIndex}:${actionIndex}`;
    setExecutingKey(key);
    setError(null);
    try {
      const exec = await executeAiActionForCurrentMode(finance, action, onNavigate);
      setMessages((prev) =>
        prev.map((m, i) => {
          if (i !== msgIndex) return m;
          const remaining = (m.pendingActions || []).filter((_, idx) => idx !== actionIndex);
          return {
            ...m,
            pendingActions: remaining,
            executedActions: [...(m.executedActions || []), exec.label],
          };
        }),
      );
      showToast(exec.label || 'Actie uitgevoerd.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uitvoeren mislukt.');
    } finally {
      setExecutingKey(null);
    }
  };

  const quickPrompts = SECTION_PROMPTS[activeSection] || SECTION_PROMPTS.dashboard;

  return (
    <>
      {/* Floating AI trigger button */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open AI Financiële Assistent"
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-indigo-600 text-white text-xs font-semibold shadow-lg hover:bg-indigo-700 transition-colors cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>AI Assistent</span>
        </button>
      )}

      {/* Slide-over drawer */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
          onClick={() => setOpen(false)}
        >
          <aside
            className="w-full max-w-md h-full bg-white shadow-2xl border-l border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 truncate">
                    AI Financiële Assistent
                  </h2>
                  <p className="text-[11px] text-slate-500 truncate">
                    {aiStatus
                      ? aiStatus.provider === 'gemini'
                        ? `Gemini • ${aiStatus.model}`
                        : `Ollama • ${aiStatus.model}`
                      : 'Verbonden met uw actuele cijfers'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([]);
                      setError(null);
                    }}
                    title="Gesprek wissen"
                    aria-label="Gesprek wissen"
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Sluiten"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Chat body */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-100 text-xs text-slate-700 leading-relaxed">
                    <p className="font-semibold text-indigo-950 mb-1">
                      Stel vragen of laat wijzigingen uitvoeren
                    </p>
                    <p>
                      Ik heb zicht op uw actuele vermogen, vastgoed, inkomsten, spaarproducten,
                      beleggingen, uitgaven en auto&apos;s. U kunt ook vragen om boekingen toe te
                      voegen of aan te passen.
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-2">
                      Suggesties voor deze pagina
                    </p>
                    <div className="space-y-1.5">
                      {quickPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void sendMessage(prompt)}
                          className="w-full text-left px-3 py-2 text-xs text-slate-700 bg-slate-50 hover:bg-indigo-50 hover:text-indigo-900 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-800 border border-slate-200'
                      }`}
                    >
                      {msg.content}
                    </div>

                    {msg.executedActions && msg.executedActions.length > 0 && (
                      <div className="mt-1.5 max-w-[90%] space-y-1">
                        {msg.executedActions.map((label, i) => (
                          <div
                            key={i}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{label}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.pendingActions && msg.pendingActions.length > 0 && (
                      <div className="mt-1.5 w-[90%] space-y-1.5">
                        {msg.pendingActions.map((act, aIdx) => {
                          const key = `${idx}:${aIdx}`;
                          return (
                            <div
                              key={key}
                              className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2"
                            >
                              <div className="flex items-start gap-1.5 min-w-0">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 mt-0.5 shrink-0" />
                                <span className="truncate">
                                  {act.label || `Verwijder item (${act.collection})`}
                                </span>
                              </div>
                              <button
                                type="button"
                                disabled={executingKey === key}
                                onClick={() => void handleConfirmPendingAction(idx, aIdx, act)}
                                className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700 disabled:opacity-50 shrink-0 cursor-pointer"
                              >
                                {executingKey === key ? 'Bezig...' : 'Bevestig'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {msg.actionErrors && msg.actionErrors.length > 0 && (
                      <div className="mt-1.5 max-w-[90%] p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
                        {msg.actionErrors.join(' ')}
                      </div>
                    )}
                  </div>
                ))
              )}

              {sending && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                  <span>Analyseert uw cijfers...</span>
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {error}
                </div>
              )}
            </div>

            {/* Composer */}
            <div className="p-3 border-t border-slate-200 bg-white space-y-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage(input);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={sending}
                  placeholder="Stel een vraag of geef een opdracht..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  aria-label="Versturen"
                  className="p-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
              <p className="text-[10px] text-slate-400 text-center">{AI_DISCLAIMER}</p>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
