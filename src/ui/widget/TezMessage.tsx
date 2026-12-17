'use client';

import { formatDateTime, formatTime, formatWeekday } from '@/i18n/format';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { DocView } from '@/ui/doc/DocView';
import { useDeviceTimeZone } from '@/ui/shell/TimeZoneCookie';
import { type TezActions, type TezBody, TezMessageView, tezLabels } from '@/ui/ticket/TezMessageView';
import { fill, useWidget } from './session';

// Ответ AI-помощника в виджете (волна 7, T1; раздел 8.6 ТЗ, FR-AI-08, UX-B-01..05; решение 0158). Вид общий с
// сообщением Теза на портале (HDA2, Д9): ui/ticket/TezMessageView.tsx, подпись "Тез · AI-ассистент", строка "Ответ
// подготовлен AI", кнопки "Помогло", "Не помогло", "Нужен сотрудник". Рисуется только для сообщения с автором ai и
// только из данных проекции (GET /api/embed/tickets/{номер}): текст клиента этого вида не получает. Ни одного слова
// модели: вступление и вопросы по идентификаторам из текстов виджета, заголовок и шаги из опубликованного решения.

/** ref null: статья без страницы (фрагмент для AI, веха K4): текст без ссылки на портал. */
type Solution = { title: string; doc: unknown; locale: string; isMachine: boolean; notTranslated: boolean; updated: boolean; ref: string | null };
export type TezAi = { actionable: boolean; canResolve: boolean } & (
  | { kind: 'answer'; introId: string; solution: Solution | null }
  | { kind: 'clarify'; options: { articleId: string; title: string }[] | null }
  | { kind: 'handoff'; questionIds: string[]; dueOn: string | null; startOn: string | null }
  | { kind: 'ack'; dueOn: string | null; startOn: string | null }
  | { kind: 'known_problem'; problem: { title: string; status: string; body: string; workaround: { title: string; ref: string } | null } | null }
  | { kind: 'outage'; announcement: { title: string; body: string | null; locale: string } | null }
);
export type TezFeedback = { messageId: string; choice: 'helped' | 'not_helped' | 'need_staff' | 'pick'; articleId?: string };

/** Ключ нажатой кнопки: по нему виджет показывает отправку только у неё (HDA2, Д9). */
export const tezFeedbackKey = (f: TezFeedback) => `${f.messageId}:${f.choice}:${f.articleId ?? ''}`;

/**
 * pending: ключ кнопки, ответ на которую сейчас уходит (tezFeedbackKey), или null. Отправку показывает только нажатая
 * кнопка, как на портале; повторное нажатие любой кнопки до ответа ничего не отправляет (busy).
 */
export function TezMessage({ messageId, ai, createdOn, busy, pending, onFeedback }: { messageId: string; ai: TezAi; createdOn: string; busy: boolean; pending: string | null; onFeedback(feedback: TezFeedback): void }) {
  const w = useWidget();
  const l = w.labels;
  const text = (key: string) => l[`tez.${key}`] ?? '';
  const locale = isLocale(w.locale) ? w.locale : DEFAULT_LOCALE;
  // Тот же вид даты, что на портале (решение 0194): время сообщения и срок в поясе устройства клиента (веха CA,
  // FR-I18N-08; решение 0313). Срок считается по календарю поддержки (FR-SLA-08), меняется только показ момента.
  const device = useDeviceTimeZone();
  const when = formatDateTime(new Date(createdOn), locale, device);
  const due = (p: { dueOn: string | null; startOn: string | null }, prefix: 'handoff' | 'ack') =>
    p.startOn
      ? fill(text(`${prefix}.dueStart`), { day: formatWeekday(new Date(p.startOn), locale, device), time: formatTime(new Date(p.startOn), locale, device) })
      : p.dueOn
        ? fill(text(`${prefix}.due`), { when: formatDateTime(new Date(p.dueOn), locale, device) })
        : null;

  // Подтверждение без помощника (FR-AI-15): без знака Теза и подписи.
  if (ai.kind === 'ack')
    return (
      <Card className="flex flex-col gap-1 p-3" data-author="support" data-message-kind="ack">
        <p className="text-sm text-secondary-foreground">{when}</p>
        <p>{text('ack.title')}</p>
        {due(ai, 'ack') && <p>{due(ai, 'ack')}</p>}
      </Card>
    );

  const portalLink = (ref: string, label: string, className = 'self-start text-link underline underline-offset-2') => (
    <a href={w.nav.portalHref(`/help/a/${ref}`)} target="_blank" rel="noopener noreferrer" className={className}>
      {label}
    </a>
  );
  const button = (c: { choice: TezFeedback['choice']; label: string; articleId?: string }, ariaLabel?: string) => {
    const feedback: TezFeedback = { messageId, choice: c.choice, ...(c.articleId ? { articleId: c.articleId } : {}) };
    const sending = busy && pending === tezFeedbackKey(feedback);
    return (
      <Button
        key={`${c.choice}-${c.articleId ?? ''}`}
        variant={c.choice === 'helped' ? 'primary' : 'secondary'}
        aria-label={ariaLabel}
        disabled={sending}
        aria-busy={sending}
        onClick={() => {
          if (!busy) onFeedback(feedback);
        }}
      >
        {c.label}
      </Button>
    );
  };
  const needStaff = button({ choice: 'need_staff', label: text('actions.needStaff') });

  let body: TezBody;
  let actions: TezActions | null = null;
  if (ai.kind === 'answer') {
    const s = ai.solution;
    body = {
      kind: 'answer',
      solution: s && {
        intro: text(`intro.${ai.introId}`),
        notes: [...(s.updated ? [text('updated')] : []), ...(s.notTranslated ? [text('notTranslated')] : []), ...(s.isMachine ? [text('machine')] : [])],
        title: s.title,
        locale: s.locale,
        steps: <DocView doc={s.doc as SolutionDoc} internalHref={w.nav.portalHref} labels={{ warning: l['view.warning'] ?? '', info: l['view.info'] ?? '', step: (n) => fill(l['view.step'] ?? '', { n }) }} />,
        link: s.ref && portalLink(s.ref, text('openFull')),
      },
    };
    actions = {
      buttons: [
        ...(s ? [...(ai.canResolve ? [button({ choice: 'helped', label: text('actions.helped') })] : []), button({ choice: 'not_helped', label: text('actions.notHelped') })] : []),
        needStaff,
      ],
    };
  } else if (ai.kind === 'clarify') {
    body = { kind: 'clarify', question: ai.options ? fill(text('clarify'), { a: ai.options[0]?.title ?? '', b: ai.options[1]?.title ?? '' }) : null };
    // Вариант: заголовок текстом, рядом кнопка "Выбрать" с полным именем (HDA2, У5).
    actions = {
      options: (ai.options ?? []).map((o) => ({
        key: o.articleId,
        title: o.title,
        pick: button({ choice: 'pick', articleId: o.articleId, label: text('pickShort') }, fill(text('pick'), { title: o.title })),
      })),
      buttons: [needStaff],
    };
  } else if (ai.kind === 'known_problem') {
    const p = ai.problem;
    body = {
      kind: 'known_problem',
      problem: p && {
        title: p.title,
        status: fill(text('knownProblem.status'), { status: l[`problemStatuses.${p.status}`] ?? p.status }),
        body: p.body,
        workaround: p.workaround && portalLink(p.workaround.ref, p.workaround.title, 'text-link underline underline-offset-2'),
      },
    };
  } else if (ai.kind === 'outage') body = { kind: 'outage', announcement: ai.announcement };
  else body = { kind: 'handoff', due: due(ai, 'handoff'), questions: ai.questionIds.map((q) => text(`questions.${q}`)) };

  return <TezMessageView kind={ai.kind} when={when} labels={tezLabels(text)} body={body} actions={ai.actionable ? actions : null} />;
}
