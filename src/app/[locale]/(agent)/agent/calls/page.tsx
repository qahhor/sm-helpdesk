import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { type CallFilter, listCalls } from '@/modules/hdh/api/calls';
import { callMediaOf, type CallMediaView, mediaAccess } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { bindFromListAction } from './actions';
import { EmptyState } from '@/ui/components/EmptyState';
import { cn } from '@/ui/cn';

export const generateMetadata = localizedTitle('agent.calls.title');

// Раздел "Звонки" (веха C6; ТЗ 19.14, 19.15; план C6, решение 9; решение 0271): звонки АТС за 30 дней, свежие сверху.
// Отборы: все, пропущенные, не разобраны после разговора, мои. Номер здесь целиком: перезвонить вручную, пока звонок
// из обращения не подключён у АТС (ответ владельца 0271, п. 2). Клиент этого раздела не видит.

const FILTERS: CallFilter[] = ['all', 'missed', 'unbound', 'mine'];

const duration = (s: number | null) => (s === null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

const RESULTS = new Set(['already_bound', 'not_found', 'invalid_input', 'call_in_progress', 'forbidden']);

export default async function CallsPage({ searchParams }: { searchParams: Promise<{ filter?: string; page?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin'] });
  const t = await getTranslations('agent.calls');
  const d = await getDates();
  const params = await searchParams;
  const filter = FILTERS.find((f) => f === params.filter) ?? 'all';
  const page = Math.min(Math.max(Number(params.page) || 1, 1), 100);
  const { rows, hasMore } = await listCalls(staff, { filter, page });
  // Записи и расшифровка (веха C7): столбец только при включённой настройке, иначе раздел как в C6.
  const access = await mediaAccess(staff);
  const withMedia = access.recording || access.transcription;
  const media: Map<string, CallMediaView> = withMedia ? await callMediaOf(staff, rows.map((r) => r.callId)) : new Map();
  const mediaLabel = (m: CallMediaView | undefined) => (m?.transcript ? t(`media.states.${m.transcript}`) : m?.recording ? t('media.hasRecording') : t('media.open'));
  return (
    <>
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p className="text-secondary-foreground">{t('intro')}</p>
      {params.done === 'bound' && <Alert tone="success">{t('bound')}</Alert>}
      {params.error && RESULTS.has(params.error) && <Alert tone="danger">{t(`card.errors.${params.error}`)}</Alert>}
      <nav aria-label={t('filters.label')} className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={f === 'all' ? '/agent/calls' : `/agent/calls?filter=${f}`}
            aria-current={f === filter ? 'page' : undefined}
            className={cn('rounded-control border px-3 py-1 text-sm', f === filter ? 'border-primary bg-card-soft font-semibold' : 'border-border text-link')}
          >
            {t(`filters.${f}`)}
          </Link>
        ))}
      </nav>
      <Card>
        <CardContent className="pt-6">
          {rows.length === 0 ? (
            <EmptyState title={t('empty')} text={t('emptyText')} heading="h2" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-calls-table="">
                <caption className="sr-only">{t('caption')}</caption>
                <thead>
                  <tr className="border-b border-border text-start text-secondary-foreground">
                    <th scope="col" className="py-2 pe-3 font-medium">{t('columns.time')}</th>
                    <th scope="col" className="py-2 pe-3 font-medium">{t('columns.direction')}</th>
                    <th scope="col" className="py-2 pe-3 font-medium">{t('columns.number')}</th>
                    <th scope="col" className="py-2 pe-3 font-medium">{t('columns.status')}</th>
                    <th scope="col" className="py-2 pe-3 font-medium">{t('columns.duration')}</th>
                    <th scope="col" className="py-2 pe-3 font-medium">{t('columns.extension')}</th>
                    <th scope="col" className="py-2 font-medium">{t('columns.ticket')}</th>
                    {withMedia && <th scope="col" className="py-2 ps-3 font-medium">{t('media.column')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.callId} className="border-b border-border last:border-0" data-call-row={r.status}>
                      <td className="py-2 pe-3 whitespace-nowrap">{d.dateTime(r.startedOn)}</td>
                      <td className="py-2 pe-3">{t(`direction.${r.direction}`)}</td>
                      <td className="py-2 pe-3 whitespace-nowrap tabular-nums">{r.number ?? t('hidden')}</td>
                      <td className="py-2 pe-3">
                        {t(`status.${r.status}`)}
                        {r.outcome === 'not_client' && <span className="text-muted-foreground"> · {t('notClient')}</span>}
                        {r.outcome === null && r.ticketNumber === null && (r.status === 'ended' || r.status === 'answered') && <span className="font-semibold"> · {t('unbound')}</span>}
                      </td>
                      <td className="py-2 pe-3 tabular-nums">{duration(r.durationS)}</td>
                      <td className="py-2 pe-3">{r.extension ?? ''}</td>
                      <td className="py-2">
                        {r.ticketNumber ? (
                          <Link href={`/agent/tickets/SUP-${r.ticketNumber}`} className="text-link underline-offset-2 hover:underline">
                            SUP-{r.ticketNumber}
                          </Link>
                        ) : r.outcome === null && r.status === 'ended' ? (
                          <details data-call-row-bind="">
                            <summary className="cursor-pointer text-link">{t('handle')}</summary>
                            <div className="mt-2 flex flex-col gap-2">
                              <form action={bindFromListAction} className="flex flex-wrap items-end gap-2">
                                <input type="hidden" name="callId" value={r.callId} />
                                <div className="flex flex-col gap-1">
                                  <Label htmlFor={`bind-${r.callId}`}>{t('card.ticketNumber')}</Label>
                                  <Input id={`bind-${r.callId}`} name="ticketNumber" inputMode="numeric" required className="w-32" />
                                </div>
                                <Button type="submit" variant="secondary" size="small">
                                  {t('link')}
                                </Button>
                              </form>
                              <div className="flex flex-wrap gap-2">
                                <Link href={`/agent/tickets/new?call=${r.callId}`} className="text-link underline-offset-2 hover:underline">
                                  {t('card.newTicket')}
                                </Link>
                                <form action={bindFromListAction}>
                                  <input type="hidden" name="callId" value={r.callId} />
                                  <input type="hidden" name="notClient" value="1" />
                                  <Button type="submit" variant="ghost" size="small">
                                    {t('card.notClient')}
                                  </Button>
                                </form>
                              </div>
                            </div>
                          </details>
                        ) : null}
                      </td>
                      {withMedia && (
                        <td className="py-2 ps-3 whitespace-nowrap" data-call-media-cell="">
                          {media.has(r.callId) || r.status === 'ended' ? (
                            // Видимый текст ссылки входит в её имя, время звонка только дополнением для чтения с экрана (WCAG 2.5.3).
                            <Link href={`/agent/calls/${r.callId}`} className="text-link underline-offset-2 hover:underline">
                              {mediaLabel(media.get(r.callId))}
                              <span className="sr-only">{t('media.rowContext', { time: d.dateTime(r.startedOn) })}</span>
                            </Link>
                          ) : null}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(page > 1 || hasMore) && (
            <nav aria-label={t('pages')} className="mt-4 flex gap-3 text-sm">
              {page > 1 && (
                <Link href={`/agent/calls?filter=${filter}&page=${page - 1}`} className="text-link underline-offset-2 hover:underline">
                  {t('prev')}
                </Link>
              )}
              {hasMore && (
                <Link href={`/agent/calls?filter=${filter}&page=${page + 1}`} className="text-link underline-offset-2 hover:underline">
                  {t('next')}
                </Link>
              )}
            </nav>
          )}
        </CardContent>
      </Card>
    </>
  );
}
