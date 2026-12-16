'use client';

import { ChevronDown, ChevronUp, PhoneCall } from 'lucide-react';
import { useActionState, useCallback, useEffect, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Button, buttonVariants } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { QUEUE_STREAM_URL, useLive } from '@/ui/realtime/live';
import { SETTLE_MS, WORKSPACE_API, workspaceGet } from '@/ui/agent/workspace-requests';
import { type BindState, bindCallAction, type CallCardView } from './actions';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';

// Карточка звонка поверх рабочего места (веха C6; ТЗ 19.14, CH-46, CH-47; план C6, решение 5). Появляется у
// сотрудника, чей внутренний номер звонит: сигнал потока событий без данных, карточку сервер читает от его имени.
// Подсказка по номеру помечена "личность не подтверждена" (C-T4): номер обращения сотрудник выбирает сам, поле не
// заполняется обращением неподтверждённого человека. Разбор после разговора: к обращению с итогом, новое обращение или
// "не клиент"; у звонка из обращения только итог. Карточку можно свернуть в полосу. Без потока опрос раз в 5 секунд.

export type CallCardLabels = {
  region: string;
  incoming: string;
  outgoing: string;
  ended: string;
  hidden: string;
  maybe: string;
  unconfirmed: string;
  openTickets: string;
  open: string;
  /** Имя ссылки "Открыть" со ссылкой на обращение: строка ICU с {number} (HDH1, Д6). */
  openTicket: string;
  linkHere: string;
  linkHereShort: string;
  ofTicket: string;
  newTicket: string;
  notClient: string;
  summary: string;
  summaryFor: string;
  ticketNumber: string;
  ticketHint: string;
  afterTalk: string;
  /** Ссылка на страницу записи и расшифровки завершённого разговора (веха C7). */
  media?: string;
  save: string;
  collapse: string;
  expand: string;
};

const pad = (n: number) => String(n).padStart(2, '0');
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');

function Elapsed({ from }: { from: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const seconds = now === null ? 0 : Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
  return <span className="tabular-nums text-secondary-foreground">{`${Math.floor(seconds / 60)}:${pad(seconds % 60)}`}</span>;
}

export function CallCard({ labels }: { labels: CallCardLabels }) {
  const [card, setCard] = useState<CallCardView | null>(null);
  // Обычный запрос, а не действие сервера: чтение карточки не стоит в очереди действий сотрудника (план IMP2, решение 3).
  const load = useCallback(() => {
    workspaceGet<CallCardView | null>(WORKSPACE_API.callCard).then(setCard, () => undefined);
  }, []);
  // Первое чтение после паузы открытия страницы (SETTLE_MS); новый звонок приходит сигналом потока сразу.
  useEffect(() => {
    const timer = window.setTimeout(load, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [load]);
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'call' || signal === 'resync' || signal === 'poll') load();
  });
  // Новый звонок: своя карточка со своим состоянием формы (ошибка прошлого звонка не переносится).
  return card ? <CardBody key={card.callId} card={card} labels={labels} reload={load} /> : null;
}

function CardBody({ card, labels, reload }: { card: CallCardView; labels: CallCardLabels; reload: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const [ticket, setTicket] = useState(card.ticketNumber ? String(card.ticketNumber) : '');
  // Итог разговора в состоянии карточки (HDH1, У6): ответ действия с ошибкой не стирает набранный текст.
  const [summary, setSummary] = useState('');
  const [state, action] = useActionState<BindState, FormData>(bindCallAction, null);
  useEffect(() => {
    if (state?.done) reload();
  }, [state, reload]);
  const done = card.status === 'ended' || card.status === 'missed';
  const title = done ? labels.ended : card.direction === 'in' ? labels.incoming : labels.outgoing;
  const bound = card.outcome !== null;
  return (
    <section
      aria-label={labels.region}
      data-call-card={card.status}
      className="fixed inset-x-4 bottom-4 z-floating mx-auto flex max-h-sheet max-w-md flex-col gap-3 overflow-y-auto rounded-card border border-border bg-card p-4 text-card-foreground shadow-card tablet:inset-x-auto tablet:end-4"
    >
      {/* Объявление для программ экранного доступа: один раз на звонок, фокус не переносится. */}
      <p role="status" className="sr-only">
        {`${title} ${card.number ?? labels.hidden}`}
      </p>
      <header className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <PhoneCall aria-hidden className="size-4" />
          {title}
        </h2>
        <span className="flex items-center gap-2 text-sm">
          <span data-call-number="">{card.number ?? labels.hidden}</span>
          {!done && <Elapsed from={card.answeredOn ?? card.startedOn} />}
          <Button type="button" variant="ghost" size="icon" aria-expanded={!collapsed} aria-label={collapsed ? labels.expand : labels.collapse} onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? <ChevronUp aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}
          </Button>
        </span>
      </header>
      {!collapsed && (
        <>
          {card.hint && (
            <div className="flex flex-col gap-1" data-call-hint="">
              <p aria-describedby="call-hint-unconfirmed">{fill(labels.maybe, { name: card.hint.name, org: card.hint.orgName })}</p>
              <div id="call-hint-unconfirmed">
                <Alert tone="info" live={false}>
                  {labels.unconfirmed}
                </Alert>
              </div>
            </div>
          )}
          {card.ticketNumber && <p className="text-sm">{fill(labels.ofTicket, { number: formatTicketRef(card.ticketNumber) })}</p>}
          {card.tickets.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold text-secondary-foreground">{labels.openTickets}</h3>
              <ul className="flex flex-col divide-y divide-border text-sm">
                {card.tickets.map((t) => (
                  <li key={t.number} className="flex items-center justify-between gap-2 py-1">
                    <span className="min-w-0 truncate">
                      {formatTicketRef(t.number)} {t.title}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {done && !bound && (
                        <Button type="button" variant="ghost" size="small" onClick={() => setTicket(String(t.number))} aria-label={fill(labels.linkHere, { number: formatTicketRef(t.number) })}>
                          {labels.linkHereShort}
                        </Button>
                      )}
                      <Link href={ticketPath(t.number)} aria-label={fill(labels.openTicket, { number: formatTicketRef(t.number) })} className="text-link underline-offset-2 hover:underline">
                        {labels.open}
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {state?.error && <Alert tone="danger">{state.error}</Alert>}
          {!done && <p className="text-sm text-muted-foreground">{labels.afterTalk}</p>}
          {/* Запись и расшифровка (веха C7): страница звонка, кнопки на ней показываются только при включённых настройках. */}
          {card.status === 'ended' && labels.media && (
            <Link href={`/agent/calls/${card.callId}`} className="self-start text-sm text-link underline-offset-2 hover:underline" data-call-card-media="">
              {labels.media}
            </Link>
          )}
          {done && !bound && (
            <div className="flex flex-wrap gap-2">
              <Link href={`/agent/tickets/new?call=${card.callId}`} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                {labels.newTicket}
              </Link>
              <form action={action}>
                <input type="hidden" name="callId" value={card.callId} />
                <input type="hidden" name="notClient" value="1" />
                <SubmitButton variant="secondary" size="small">
                  {labels.notClient}
                </SubmitButton>
              </form>
            </div>
          )}
          {done && (!bound || card.needsSummary) && (
            <form action={action} className="flex flex-col gap-2 border-t border-border pt-3" data-call-bind="">
              <input type="hidden" name="callId" value={card.callId} />
              {bound ? (
                <input type="hidden" name="ticketNumber" value={card.ticketNumber ?? ''} />
              ) : (
                <div className="flex flex-col gap-1">
                  <Label htmlFor="call-ticket">{labels.ticketNumber}</Label>
                  <Input id="call-ticket" name="ticketNumber" inputMode="numeric" required value={ticket} onChange={(e) => setTicket(e.target.value)} aria-describedby="call-ticket-hint" />
                  <p id="call-ticket-hint" className="text-xs text-muted-foreground">
                    {labels.ticketHint}
                  </p>
                </div>
              )}
              <div className="flex flex-col gap-1">
                <Label htmlFor="call-summary">{bound ? labels.summaryFor : labels.summary}</Label>
                <Textarea id="call-summary" name="summary" maxLength={2000} required={bound} className="min-h-20" value={summary} onChange={(e) => setSummary(e.target.value)} />
              </div>
              <SubmitButton className="self-end">{labels.save}</SubmitButton>
            </form>
          )}
        </>
      )}
    </section>
  );
}
