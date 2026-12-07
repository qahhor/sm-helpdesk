import { createTranslator } from 'next-intl';
import type { Locale } from '@/i18n/locales';
import en from '../../../messages/en.json';
import ru from '../../../messages/ru.json';
import uz from '../../../messages/uz.json';

// Модуль hdh: резюме разговора посетителя с чат-ботом для сотрудника (веха C4; CH-05, CH-44; план C4, решение 5).
// Пишет код, не модель: строки из messages/*.json (channels.site.summary) на языке обращения, как другие внутренние
// заметки системы. Текст посетителя вставляется как есть, без разметки.

const MESSAGES = { ru, uz, en } as const;

export type SummaryLine =
  | { kind: 'visitor'; name: string; phone: string }
  | { kind: 'page'; page: string }
  | { kind: 'question'; text: string }
  | { kind: 'answered'; articles: string }
  | { kind: 'no_answer' }
  | { kind: 'options'; articles: string }
  | { kind: 'limited' }
  | { kind: 'rating'; helped: boolean }
  | { kind: 'reason' };

export function summaryText(locale: Locale, lines: SummaryLine[]): string {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.site.summary' });
  const out = [t('title')];
  for (const line of lines) {
    if (line.kind === 'visitor') out.push(t('visitor', { name: line.name, phone: line.phone }));
    else if (line.kind === 'page') out.push(t('page', { page: line.page }));
    else if (line.kind === 'question') out.push(t('question', { text: line.text }));
    else if (line.kind === 'answered') out.push(t('answered', { articles: line.articles }));
    else if (line.kind === 'no_answer') out.push(t('noAnswer'));
    else if (line.kind === 'options') out.push(t('options', { articles: line.articles }));
    else if (line.kind === 'limited') out.push(t('limited'));
    else if (line.kind === 'rating') out.push(line.helped ? t('helped') : t('notHelped'));
    else out.push(t('reason'));
  }
  return out.join('\n');
}

/** Тема обращения посетителя без вопроса: "Чат на сайте: имя". */
export function visitorTitle(locale: Locale, name: string): string {
  return createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.site.summary' })('ticketTitle', { name });
}
