import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  MessageSquarePlus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import type { AppSection } from '../types/finance';

interface SectionInsight {
  summary: string;
  suggestions: string[];
  provider: string;
  model: string;
  disclaimer: string;
}

const SECTION_LABELS: Record<AppSection, string> = {
  dashboard: 'Dashboard',
  inkomsten: 'Inkomsten',
  vastgoed: 'Vastgoed',
  sparen: 'Spaarproducten',
  uitgaven: 'Vaste uitgaven',
  autos: "Auto's",
  analyse: 'Groeiprognose',
  import: 'Import & Back-up',
};

const DEFAULT_DISCLAIMER =
  'Let op: De AI kan fouten maken en geeft geen officieel financieel, fiscaal of juridisch advies. Controleer cijfers en beslissingen altijd zelf.';

export function AiContextInsightCard({
  activeSection,
  onAskFollowUp,
}: {
  activeSection: AppSection;
  onAskFollowUp: (prompt: string) => void;
}) {
  const { authMode } = useFinance();
  const [collapsed, setCollapsed] = useState(false);
  const [cache, setCache] = useState<Partial<Record<AppSection, SectionInsight>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (authMode !== 'standalone') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai/settings', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          provider: string;
          hasApiKey: boolean;
          hasEnvGeminiKey: boolean;
        };
        if (!cancelled) {
          setAiConfigured(
            data.provider === 'ollama' || data.hasApiKey || data.hasEnvGeminiKey,
          );
        }
      } catch {
        if (!cancelled) setAiConfigured(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authMode, activeSection]);

  const fetchInsight = useCallback(
    async (section: AppSection) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/ai/insight', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ activeSection: section }),
        });
        const data = (await res.json().catch(() => ({}))) as SectionInsight & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Kon AI-inzicht niet laden.');
        }
        setCache((prev) => ({ ...prev, [section]: data }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Kon AI-inzicht niet laden.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Manual-only: do not auto-fetch on tab switch to avoid API rate limits

  if (authMode !== 'standalone') {
    return null;
  }

  const current = cache[activeSection];

  return (
    <div className="mb-5 rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50/70 via-white to-slate-50 p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-900">
              AI Context & Suggesties — {SECTION_LABELS[activeSection]}
            </div>
            {current && (
              <div className="text-[11px] text-slate-500">
                {current.provider === 'ollama' ? 'Ollama' : 'Gemini'} • {current.model}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {aiConfigured && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchInsight(activeSection)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Analyseren...' : current ? 'Ververs' : 'Genereer AI-samenvatting'}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onAskFollowUp(
                `Geef me meer uitleg en concrete suggesties voor "${SECTION_LABELS[activeSection]}".`,
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
          >
            <MessageSquarePlus className="w-3 h-3" />
            Vraag door
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1 text-slate-500 hover:text-slate-700"
            title={collapsed ? 'Uitklappen' : 'Inklappen'}
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3 space-y-2.5">
          {aiConfigured === false && (
            <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
              <span>
                Koppel een AI-provider (Gemini of lokale Ollama) om op elke pagina automatische
                duiding en suggesties te zien.
              </span>
              <button
                type="button"
                onClick={() => onAskFollowUp('')}
                className="shrink-0 px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-100 rounded-md hover:bg-indigo-200"
              >
                AI instellen
              </button>
            </div>
          )}

          {aiConfigured && !current && !loading && !error && (
            <div className="text-xs text-slate-600">
              Klik op <strong>Genereer AI-samenvatting</strong> om een korte duiding en suggesties
              voor deze pagina op te halen.
            </div>
          )}

          {loading && !current && (
            <div className="text-xs text-slate-500 animate-pulse">
              AI analyseert de gegevens van {SECTION_LABELS[activeSection]}...
            </div>
          )}

          {error && (
            <div className="flex items-center gap-1.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {current && (
            <div className="space-y-2">
              <p className="text-xs text-slate-800 leading-relaxed">{current.summary}</p>
              {current.suggestions.length > 0 && (
                <ul className="space-y-1">
                  {current.suggestions.map((s, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-1.5 text-xs text-slate-700 bg-white/80 rounded-md px-2.5 py-1.5 border border-indigo-100"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <p className="text-[11px] text-slate-500 pt-1 border-t border-indigo-100/80">
            {current?.disclaimer || DEFAULT_DISCLAIMER}
          </p>
        </div>
      )}
    </div>
  );
}
