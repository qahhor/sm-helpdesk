import { AI_MODELS } from '@/modules/hda/api/constants';

// "Ход ответа Теза" словами (HDA2, У14; решение 0568): код ошибки вызова модели становится ключом текста
// agent.ticket.ai.trace.errors, идентификатор модели названием из списка моделей настроек. Неизвестный код: общий
// текст, неизвестная модель: идентификатор как есть.

/** Коды журнала hda_runs.error_code: сбой сети и ответа (client/types.ts), предел расходов (api/run.ts). */
const TRACE_ERRORS = [
  'timeout',
  'blocked_address',
  'unreachable',
  'unexpected',
  'bad_envelope',
  'truncated',
  'refusal',
  'not_json',
  'schema',
  'prompt_echo',
  'budget',
  'cutoff',
  'user',
  'org',
  'daily',
] as const;

export type TraceErrorKey = (typeof TRACE_ERRORS)[number] | 'http' | 'other';

export function traceErrorText(code: string): { key: TraceErrorKey; values: Record<string, string> } {
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return { key: 'http', values: { status: http[1]! } };
  return (TRACE_ERRORS as readonly string[]).includes(code) ? { key: code as TraceErrorKey, values: {} } : { key: 'other', values: {} };
}

/** Модель из списка (в том числе с датой выпуска в конце, как её возвращает API) или идентификатор как есть. */
export function traceModel(model: string): { known: (typeof AI_MODELS)[number] } | { raw: string } {
  const known = AI_MODELS.find((id) => model === id || model.startsWith(`${id}-`));
  return known ? { known } : { raw: model };
}
