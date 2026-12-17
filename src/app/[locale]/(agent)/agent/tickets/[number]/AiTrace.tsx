import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { SolutionRef } from '@/ui/components/SolutionRef';
import { AI_TRACE_LIMIT, type AiTrace as Trace } from '@/modules/hda/api/trace';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { aiPercent } from '@/lib/ai-format';
import { traceErrorText, traceModel } from './ai-trace-format';

// "Ход ответа Теза" в блоке AI страницы обращения (план GAP1, пункт CR-5; решение 0522; идея Hugo Observability).
// Свёрнутая шкала вызовов модели по обращению: время, цель, итог, решение кода, причина передачи, уверенность, найденные
// решения с оценкой, длительность и стоимость. Без текста запроса и ответа: журнал его не хранит. Только сотруднику.
// HDA2, У12 и У14 (решение 0568): уверенность в процентах, код ошибки словами, модель названием, итог по всем вызовам.

const TONE = { ok: 'green', invalid_response: 'orange', failed: 'danger', limited: 'orange', repeated: 'gray' } as const;

export async function AiTrace({ trace }: { trace: Trace }) {
  if (trace.steps.length === 0) return null;
  const t = await getTranslations('agent.ticket');
  const tp = await getTranslations('agent.settings.ai.purposes');
  const tm = await getTranslations('agent.settings.ai.modelNames');
  const locale = await getLocale();
  const modelName = (model: string) => {
    const found = traceModel(model);
    return 'known' in found ? tm(found.known) : found.raw;
  };
  const errorText = (code: string) => {
    const { key, values } = traceErrorText(code);
    return t(`ai.trace.errors.${key}`, values);
  };
  const format = await getFormatter();
  const d = await getDates();
  const seconds = (ms: number) => format.number(ms / 1000, { maximumFractionDigits: 1 });
  const cost = (usd: number) => format.number(usd, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  const score = (value: number) => format.number(value, { maximumFractionDigits: 2, minimumFractionDigits: 2 });

  return (
    <details className="rounded-control border border-border p-2" data-ai-trace>
      <DisclosureSummary className="font-semibold">{t('ai.trace.title')}</DisclosureSummary>
      <p className="mt-2 text-xs text-secondary-foreground" data-ai-trace-total>
        {t('ai.trace.total', { count: trace.total.count, seconds: seconds(trace.total.latencyMs), cost: cost(trace.total.costUsd) })}
      </p>
      <ol className="mt-2 flex flex-col gap-2">
        {trace.steps.map((step, index) => (
          <li key={`${step.at.toISOString()}-${index}`} className="flex flex-col gap-1 border-s-2 border-border ps-2" data-ai-trace-step={step.purpose}>
            <span className="flex flex-wrap items-center gap-2">
              <time dateTime={step.at.toISOString()} className="tabular-nums text-secondary-foreground">
                {d.dateTime(step.at)}
              </time>
              <span className="font-medium">{tp.has(step.purpose) ? tp(step.purpose) : step.purpose}</span>
              <StatusLabel tone={TONE[step.outcome]}>{t(`ai.trace.outcomes.${step.outcome}`)}</StatusLabel>
            </span>
            {(step.decision || step.confidence !== null) && (
              <span className="break-words" data-ai-trace-decision={step.decision ?? undefined}>
                {step.decision && t(`ai.trace.decisions.${step.decision}`)}
                {step.decision === 'handoff' && step.handoffReason && `: ${t(`aiReasons.${step.handoffReason}`)}`}
                {step.confidence !== null && `${step.decision ? ', ' : ''}${t('ai.trace.confidence', { value: aiPercent(step.confidence, locale) })}`}
              </span>
            )}
            {step.found.length > 0 && (
              <span className="flex flex-wrap gap-x-2" data-ai-trace-found>
                {t('ai.trace.found')}:
                {step.found.map((f) => (
                  <span key={f.number} className="tabular-nums">
                    <SolutionRef number={f.number} /> ({score(f.score)})
                  </span>
                ))}
              </span>
            )}
            <span className="flex flex-wrap gap-x-2 text-xs text-secondary-foreground">
              <span className="tabular-nums">{t('ai.trace.latency', { seconds: seconds(step.latencyMs) })}</span>
              <span className="tabular-nums">{cost(step.costUsd)}</span>
              {step.model && <span className="break-words">{modelName(step.model)}</span>}
              {step.errorCode && <span data-ai-trace-error={step.errorCode}>{errorText(step.errorCode)}</span>}
              {step.flagged && <span className="text-destructive">{t('ai.trace.flagged')}</span>}
            </span>
          </li>
        ))}
      </ol>
      {trace.total.count > trace.steps.length && <p className="mt-2 text-xs text-secondary-foreground">{t('ai.trace.more', { count: AI_TRACE_LIMIT, total: trace.total.count })}</p>}
      <p className="mt-2 text-xs text-secondary-foreground">{t('ai.trace.note')}</p>
    </details>
  );
}
