import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DraftAiWatch } from '../DraftAiWatch';
import { RESULT_PARAMS } from './result-params';

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'no_original', 'conflict']);
const TRANSLATION_ERRORS = new Set(['conflict', 'not_ready', 'forbidden', 'not_found', 'invalid_input']);

/** Итог действия получает фокус и снимается из адреса после показа (план HDK2, У17). */
export function Notice({ tone, children }: { tone?: 'success' | 'danger' | 'info'; children: ReactNode }) {
  return <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>{tone ? <Alert tone={tone}>{children}</Alert> : children}</FocusNotice>;
}

/** Отказ действия над статьёй; на странице статьи "конфликт" объясняет занятый черновик. */
export async function ErrorNotice({ error, locked = false }: { error?: string; locked?: boolean }) {
  if (!error || !ERRORS.has(error)) return null;
  const s = await getTranslations('agent.solutions');
  const k = await getTranslations('agent.kb');
  return (
    <>
      <Notice tone="danger">{s(`errors.${error}`)}</Notice>
      {locked && error === 'conflict' && <Notice tone="danger">{k('lock.restoreLocked')}</Notice>}
    </>
  );
}

/** Итоги действий, пришедшие в адресе: публикация, архив, возврат и откат версии, перевод, создание из обращения. */
export async function ResultNotices({ done, translationError }: { done?: string; translationError?: string }) {
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.solutions');
  const v = await getTranslations('agent.kb.versions');
  const tk = await getTranslations('agent.kb.translations.side');
  const texts: Record<string, () => string> = {
    restored: () => s('versions.restored'),
    rolled_back: () => v('history.rolledBack'),
    published: () => s('review.published'),
    archived: () => s('archive.done'),
    started: () => s('translations.started'),
    requested: () => s('translations.requested'),
    translation_confirmed: () => tk('confirmed'),
    translation_read: () => tk('read'),
    from_ticket: () => s('fromTicket.created'),
  };
  const text = done && Object.hasOwn(texts, done) ? texts[done]!() : null;
  return (
    <>
      {text && <Notice tone="success">{text}</Notice>}
      {translationError && TRANSLATION_ERRORS.has(translationError) && <Notice tone="danger">{tk(`errors.${translationError}`)}</Notice>}
      {done === 'code_signature_taken' && <Notice tone="info">{t('ticket.code.solutionTaken')}</Notice>}
    </>
  );
}

const STOPPED = ['not_confident', 'failed', 'limited', 'unavailable', 'disabled', 'skipped'] as const;

/** Состояние черновика, который пишет Claude: из обращений свои тексты, из статьи или релиза свои (веха K5, задача 11). */
export async function DraftAiNotice({ number, locale, status, fromTickets, machine }: { number: number; locale: string; status: string | null; fromTickets: boolean; machine: boolean }) {
  const s = await getTranslations('agent.solutions');
  const ad = await getTranslations('agent.kb.aiDraft');
  const stopped = STOPPED.find((value) => value === status);
  return (
    <>
      {status === 'pending' && (
        <DraftAiWatch number={number} locale={locale} text={fromTickets ? s('fromTicket.pending') : ad('pending')}
          texts={{ status: { failed: ad('status.failed'), limited: ad('status.limited'), unavailable: ad('status.unavailable'), disabled: ad('status.disabled'), skipped: ad('status.skipped') }, overdue: ad('overdue') }}
        />
      )}
      {stopped && (
        <Alert tone={stopped === 'not_confident' || stopped === 'failed' ? 'danger' : 'info'} data-testid="draft-ai-status">
          {fromTickets ? s(`fromTicket.ai.${stopped}`) : ad(`status.${stopped}`)}
        </Alert>
      )}
      {machine && (
        <p data-testid="machine-mark">
          <StatusLabel tone="purple">{s('versions.machine')}</StatusLabel> <span className="text-sm text-secondary-foreground">{fromTickets ? s('fromTicket.machineHint') : ad('machineHint')}</span>
        </p>
      )}
    </>
  );
}
