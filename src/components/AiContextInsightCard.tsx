import React, { useCallback, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  AI_DISCLAIMER,
  sendAiInsightRequest,
  type SectionInsightResponse,
} from '../lib/aiClient';
import type { AppSection } from '../types/finance';

const SECTION_TITLES: Record<AppSection, string> = {
  dashboard: 'Dashboard & Vermogen',
  inkomsten: 'Inkomsten',
  vastgoed: 'Vastgoed',
  sparen: 'Spaarproducten',
  beleggen: 'Beleggingen',
  uitgaven: 'Vaste uitgaven',
  autos: "Auto's & Brandstof",
  import: 'Import & Back-up',
  admin: 'Beheer & Herstel',
};

interface AiContextInsightCardProps {
  activeSection: AppSection;
  onAskFollowUp: (prompt: string) => void;
}

export function AiContextInsightCard({
  activeSection,
  onAskFollowUp,
}: AiContextInsightCardProps) {
  const finance = useFinance();
  const [expanded, setExpanded] = useState(true);
  const [cache, setCache] = useState<Partial<Record<AppSection, SectionInsightResponse>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const insight = cache[activeSection] || null;

  const generateInsight = useCallback(async () => {
    setLoading(true);
    setError(null);
    setExpanded(true);
    try {
      const data = await sendAiInsightRequest(finance, activeSection);
      setCache((prev) => ({ ...prev, [activeSection]: data }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kon geen AI-inzicht ophalen.');
    } finally {
      setLoading(false);
    }
  }, [finance, activeSection]);

  return (
    <section className="mb-6 bg-gradient-to-r from-indigo-50/80 via-white to-slate-50 border border-indigo-200/80 rounded-xl shadow-xs">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
        >
          <span className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-slate-900 truncate">
              AI Context &amp; Suggesties — {SECTION_TITLES[activeSection]}
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              {insight
                ? `Gegenereerd met ${insight.provider === 'gemini' ? 'Gemini' : 'Ollama'} (${insight.model})`
                : 'Klik om uw cijfers op deze pagina te laten analyseren door AI'}
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 ml-1" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 ml-1" />
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void generateInsight()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : insight ? (
              <RefreshCw className="w-3.5 h-3.5" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{loading ? 'Analyseren...' : insight ? 'Ververs' : 'Genereer AI-samenvatting'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onAskFollowUp(
                `Geef me een diepgaandere analyse en concrete verbeterpunten voor mijn ${SECTION_TITLES[activeSection].toLowerCase()}.`,
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50 transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Vraag door</span>
          </button>
        </div>
      </div>

      {expanded && (insight || error) && (
        <div className="px-4 pb-3.5 pt-2 border-t border-indigo-100/80 space-y-2.5">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {error}
            </div>
          )}

          {insight && (
            <>
              <p className="text-xs text-slate-800 leading-relaxed">{insight.summary}</p>
              {insight.suggestions.length > 0 && (
                <ul className="space-y-1.5">
                  {insight.suggestions.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs text-slate-700 bg-white/80 border border-slate-200/80 rounded-lg px-3 py-2"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[10px] text-slate-400">{insight.disclaimer || AI_DISCLAIMER}</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
