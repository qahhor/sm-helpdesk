import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import type { AiPayload } from '@/modules/hdt/api';
import { clientAssistantArticle } from '@/modules/hdk/api/client';
import { clientAnnouncement } from '@/modules/hdp/api/announcements';
import { publicProblemOfTicket } from '@/modules/hdp/api/client';
import { isLocale } from '@/i18n/locales';
import type { ClientContext } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { DocView } from '@/ui/doc/DocView';
import { type TezActions, type TezBody, TezMessageView, tezLabels } from '@/ui/ticket/TezMessageView';
import { aiFeedbackAction } from './actions';

// Сообщение AI-помощника в обращении клиента (ТЗ 8.6, FR-AI-08, FR-TK-18, UX-B-01..05, UX-C-15; план M5b, задача 5,
// решения 9, 10). Рисуется только для сообщения с типом автора ai и вне текста сообщения: подпись, знак Теза и кнопки
// не может получить текст клиента. Ни одного слова модели: вступление и вопросы по идентификаторам из messages/*.json,
// уточняющий вопрос собирается из заголовков решений, заголовок и шаги берутся из hdk_published на языке клиента
// (FR-SOL-10). Решение снято с публикации: "Решение больше не действует". Решение обновлено после ответа: пометка.
// Известная проблема и сбой (веха M5c, решения 22, 23): публичное название, статус и обходной путь из
// hdp_problems_public, заголовок и текст объявления на языке клиента в момент показа. Скрытая проблема и
// закончившийся сбой: короткая строка без текста. Вид общий с виджетом (HDA2, Д9): ui/ticket/TezMessageView.tsx.

type Props = {
  client: Pick<ClientContext, 'actor'>;
  number: number;
  messageId: string;
  payload: AiPayload;
  createdOn: Date;
  /** Кнопки только у последнего сообщения помощника, пока помощник ведёт обращение и ждёт реакции клиента. */
  actionable: boolean;
  /** "Помогло" решает обращение: кнопка только у автора и администратора клиента (решение 0096). */
  canResolve: boolean;
};

/**
 * Статья ответа от имени клиента (веха K4, задача 10). У фрагмента для AI нет страницы: canonicalRef null, текст
 * показывается без ссылки "Открыть полностью".
 */
async function solutionOf(client: Props['client'], articleNumber: number, locale: string) {
  return clientAssistantArticle(client, { number: articleNumber, locale });
}

type Choice = { choice: string; label: string; articleId?: string };

/**
 * Кнопка под ответом: своя форма с серверным действием. Состояние отправки только у нажатой кнопки (HDA1, часть Ж,
 * находка У9): на медленной связи клиент не жмёт второй раз. ariaLabel: полное имя кнопки "Выбрать" (HDA2, У5).
 */
function ChoiceForm({ number, messageId, c, ariaLabel }: { number: number; messageId: string; c: Choice; ariaLabel?: string }) {
  return (
    <form action={aiFeedbackAction} className="shrink-0">
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="messageId" value={messageId} />
      <input type="hidden" name="choice" value={c.choice} />
      {c.articleId && <input type="hidden" name="articleId" value={c.articleId} />}
      <SubmitButton variant={c.choice === 'helped' ? 'primary' : 'secondary'} aria-label={ariaLabel}>
        {c.label}
      </SubmitButton>
    </form>
  );
}

export async function AiMessage({ client, number, messageId, payload, createdOn, actionable, canResolve }: Props) {
  const t = await getTranslations('client.tez');
  const s = await getTranslations('client.solution');
  const locale = await getLocale();
  const d = await getClientDates();
  const when = d.dateTime(createdOn);
  const labels = tezLabels((key) => t(key as never));
  // В истории у снятого решения нет кнопки перевода на сотрудника.
  if (!actionable) labels.withdrawn = (await getTranslations('client.tickets.page'))('inactiveSolution');
  const needStaff: Choice = { choice: 'need_staff', label: t('actions.needStaff') };
  const buttons = (choices: Choice[]) => [...choices, needStaff].map((c) => <ChoiceForm key={`${c.choice}-${c.articleId ?? ''}`} number={number} messageId={messageId} c={c} />);
  // Срок в поясе клиента, как время сообщения (решение 0313): расчёт по календарю поддержки, показ момента у клиента.
  const dueText = (p: { dueOn: string | null; startOn: string | null }, prefix: 'handoff' | 'ack') => {
    if (p.startOn) {
      const at = new Date(p.startOn);
      return t(`${prefix}.dueStart`, { day: d.weekday(at), time: d.time(at) });
    }
    // Сообщение остаётся в переписке: срок пишется датой, а не словом "сегодня" (решение 0194).
    return p.dueOn ? t(`${prefix}.due`, { when: d.dateTime(p.dueOn) }) : null;
  };

  // Подтверждение без помощника (FR-AI-15): без знака Теза и подписи.
  if (payload.kind === 'ack')
    return (
      <article className="flex flex-col gap-1" data-message-kind="ack">
        <p className="text-sm text-muted-foreground">{when}</p>
        <p>{t('ack.title')}</p>
        {dueText(payload, 'ack') && <p>{dueText(payload, 'ack')}</p>}
      </article>
    );

  let body: TezBody;
  let actions: TezActions | null = null;
  if (payload.kind === 'answer') {
    const page = await solutionOf(client, payload.articleNumber, locale);
    if (!page) {
      body = { kind: 'answer', solution: null };
      if (actionable) actions = { buttons: buttons([]) };
    } else {
      const { solution } = page;
      body = {
        kind: 'answer',
        solution: {
          intro: t(`intro.${payload.introId}`),
          notes: [
            ...(solution.publishedOn.getTime() > createdOn.getTime() ? [t('updated')] : []),
            ...(page.notTranslated ? [t('notTranslated')] : []),
            ...(solution.isMachine ? [t('machine')] : []),
          ],
          title: solution.title,
          locale: solution.locale,
          steps: <DocView doc={solution.doc} labels={{ warning: s('view.warning'), info: s('view.info'), step: (n) => s('view.step', { n }) }} imageSrc={() => null} hideEmptySections />,
          link: page.canonicalRef && (
            <Link href={`/help/a/${page.canonicalRef}`} className="self-start text-link underline underline-offset-2">
              {t('openFull')}
            </Link>
          ),
        },
      };
      if (actionable)
        actions = { buttons: buttons([...(canResolve ? [{ choice: 'helped', label: t('actions.helped') }] : []), { choice: 'not_helped', label: t('actions.notHelped') }]) };
    }
  } else if (payload.kind === 'clarify') {
    const pages = await Promise.all(payload.options.map((o) => solutionOf(client, o.articleNumber, locale)));
    const titles = pages.map((p) => p?.solution.title ?? null);
    const known = titles.every((x) => x !== null);
    body = { kind: 'clarify', question: known ? t('clarify', { a: titles[0]!, b: titles[1]! }) : null };
    if (actionable)
      actions = {
        // Вариант: заголовок текстом, рядом кнопка "Выбрать" с полным именем (HDA2, У5).
        options: known
          ? payload.options.map((o, i) => ({
              key: o.articleId,
              title: titles[i]!,
              pick: <ChoiceForm number={number} messageId={messageId} c={{ choice: 'pick', articleId: o.articleId, label: t('pickShort') }} ariaLabel={t('pick', { title: titles[i]! })} />,
            }))
          : [],
        buttons: buttons([]),
      };
  } else if (payload.kind === 'known_problem') {
    const problems = await getTranslations('client.problems');
    const problem = await publicProblemOfTicket(client, { ticketNumber: number, locale: isLocale(locale) ? locale : 'ru' });
    body = {
      kind: 'known_problem',
      problem:
        problem && problem.number === payload.problemNumber
          ? {
              title: problem.publicTitle,
              status: t('knownProblem.status', { status: problems(`statuses.${problem.status === 'closed' ? 'fixed' : problem.status}`) }),
              body: problem.publicBody,
              workaround: problem.workaround && (
                <Link href={`/help/a/${problem.workaround.number}-${problem.workaround.slug}`} className="text-link underline underline-offset-2">
                  {problem.workaround.title}
                </Link>
              ),
            }
          : null,
    };
  } else if (payload.kind === 'outage') {
    const announcement = await clientAnnouncement(client, { announcementId: payload.announcementId, locale: isLocale(locale) ? locale : 'ru' });
    body = { kind: 'outage', announcement: announcement && !announcement.ended ? { title: announcement.title, body: announcement.body, locale: announcement.locale } : null };
  } else body = { kind: 'handoff', due: dueText(payload, 'handoff'), questions: payload.questionIds.map((q) => t(`questions.${q}`)) };

  return <TezMessageView kind={payload.kind} when={when} labels={labels} body={body} actions={actions} />;
}
