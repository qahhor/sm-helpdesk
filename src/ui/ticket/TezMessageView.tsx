import type { ReactNode } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { TezThinking } from '@/ui/kb/TezThinking';

// Общий вид сообщения Теза в обращении клиента: портал (tickets/[number]/AiMessage.tsx) и виджет
// (ui/widget/TezMessage.tsx) (HDA2, Д9; ТЗ 8.6, FR-AI-08, UX-B-01..05). Раньше у портала и виджета была своя разметка,
// и вид расходился. Компонент без хуков: его рисует и сервер (портал), и браузер (виджет). Данные готовит вызывающий:
// заголовки и шаги из опубликованного решения, тексты по идентификаторам из messages/*.json, ни одного слова модели.
// Кнопки тоже его: на портале формы с серверным действием, в виджете запрос с токеном. Знак Теза только через TezMark.

/** Подписи сообщения Теза: одни ключи пространства client.tez у портала и у виджета (виджет получает его как tez.*). */
export type TezLabels = {
  signature: string;
  caption: string;
  withdrawn: string;
  actionsLabel: string;
  pickShort: string;
  handoffTitle: string;
  handoffQuestions: string;
  knownProblemTitle: string;
  knownProblemWorkaround: string;
  knownProblemAfter: string;
  knownProblemGone: string;
  outageTitle: string;
  outageAfter: string;
  outageGone: string;
};

/** Подписи по ключу пространства client.tez. */
export function tezLabels(text: (key: string) => string): TezLabels {
  return {
    signature: text('signature'),
    caption: text('caption'),
    withdrawn: text('withdrawn'),
    actionsLabel: text('actions.label'),
    pickShort: text('pickShort'),
    handoffTitle: text('handoff.title'),
    handoffQuestions: text('handoff.questions'),
    knownProblemTitle: text('knownProblem.title'),
    knownProblemWorkaround: text('knownProblem.workaround'),
    knownProblemAfter: text('knownProblem.after'),
    knownProblemGone: text('knownProblem.gone'),
    outageTitle: text('outage.title'),
    outageAfter: text('outage.after'),
    outageGone: text('outage.gone'),
  };
}

/** Тело сообщения по виду ответа. null у решения, проблемы и сбоя: снято с публикации, скрыто или закончилось. */
export type TezBody =
  | { kind: 'answer'; solution: { intro: string; notes: string[]; title: string; locale: string; steps: ReactNode; link: ReactNode } | null }
  | { kind: 'clarify'; question: string | null }
  | { kind: 'handoff'; due: string | null; questions: string[] }
  | { kind: 'known_problem'; problem: { title: string; status: string; body: string; workaround: ReactNode } | null }
  | { kind: 'outage'; announcement: { title: string; body: string | null; locale: string } | null };

/**
 * Кнопки под сообщением. options: варианты уточнения (HDA2, У5): заголовок текстом с переносом по словам, рядом
 * короткая кнопка "Выбрать" (полное имя в aria-label задаёт вызывающий). Длинный заголовок внутри кнопки с
 * whitespace-nowrap был шире экрана 360 px (UX-B-08).
 */
export type TezActions = { options?: { key: string; title: string; pick: ReactNode }[]; buttons: ReactNode[] };

const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function Body({ body, labels }: { body: TezBody; labels: TezLabels }) {
  if (body.kind === 'answer') {
    const s = body.solution;
    if (!s) return <p data-testid="tez-withdrawn">{labels.withdrawn}</p>;
    return (
      <>
        <p>{s.intro}</p>
        {s.notes.map((note) => (
          <Note key={note}>{note}</Note>
        ))}
        <h3 className="font-semibold break-words" lang={s.locale}>
          {s.title}
        </h3>
        <div lang={s.locale} data-testid="tez-steps">
          {s.steps}
        </div>
        {s.link}
      </>
    );
  }
  if (body.kind === 'clarify') return body.question === null ? <p data-testid="tez-withdrawn">{labels.withdrawn}</p> : <p className="break-words">{body.question}</p>;
  if (body.kind === 'known_problem') {
    const p = body.problem;
    if (!p) return <p>{labels.knownProblemGone}</p>;
    return (
      <>
        <p>{labels.knownProblemTitle}</p>
        <h3 className="font-semibold break-words">{p.title}</h3>
        <p data-testid="tez-problem-status">{p.status}</p>
        <p className="whitespace-pre-line break-words">{p.body}</p>
        {p.workaround && (
          <p>
            {labels.knownProblemWorkaround} {p.workaround}
          </p>
        )}
        <p>{labels.knownProblemAfter}</p>
      </>
    );
  }
  if (body.kind === 'outage') {
    const a = body.announcement;
    if (!a) return <p>{labels.outageGone}</p>;
    return (
      <>
        <p>{labels.outageTitle}</p>
        <h3 className="font-semibold break-words" lang={a.locale}>
          {a.title}
        </h3>
        {a.body && (
          <p className="whitespace-pre-line break-words" lang={a.locale}>
            {a.body}
          </p>
        )}
        <p>{labels.outageAfter}</p>
      </>
    );
  }
  return (
    <>
      <p>{labels.handoffTitle}</p>
      {body.due && <p data-testid="tez-due">{body.due}</p>}
      {body.questions.length > 0 && (
        <>
          <p>{labels.handoffQuestions}</p>
          <ul className="list-disc ps-5">
            {body.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** Сообщение Теза: подпись со знаком, тело на мягкой подложке, подпись "Ответ подготовлен AI" у ответа и уточнения, кнопки. */
export function TezMessageView({ kind, when, labels, body, actions }: { kind: string; when: string; labels: TezLabels; body: TezBody; actions: TezActions | null }) {
  return (
    <article className="flex flex-col gap-2" data-author="ai" data-message-kind={kind} data-testid="tez-message">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <TezMark size={32} />
        <span>
          <span className="font-semibold text-foreground">{labels.signature}</span>, {when}
        </span>
      </p>
      <div className="flex min-w-0 flex-col gap-2 rounded-card bg-card-soft p-4">
        <Body body={body} labels={labels} />
      </div>
      {(body.kind === 'answer' || body.kind === 'clarify') && <Note>{labels.caption}</Note>}
      {actions && (
        <div role="group" aria-label={labels.actionsLabel} className="flex flex-col gap-2" data-testid="tez-actions">
          {actions.options && actions.options.length > 0 && (
            <ul className="flex flex-col gap-2">
              {actions.options.map((o) => (
                <li key={o.key} className="flex items-center gap-3 rounded-control border border-border bg-card p-3">
                  <span className="min-w-0 flex-1 break-words">{o.title}</span>
                  {o.pick}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">{actions.buttons}</div>
        </div>
      )}
    </article>
  );
}

/**
 * "Тез ищет решение" в обращении (ТЗ 8.13, состояние "Думает"; решение 23): портал и виджет (HDA2, У4). Своей живой
 * области нет: о новом ответе сообщает постоянная область TezAnnouncer (HDA2, У3).
 */
export function TezThinkingCard({ labels }: { labels: { title: string; hint: string } }) {
  return (
    <div className="rounded-card bg-card-soft p-4">
      <TezThinking labels={labels} />
    </div>
  );
}
