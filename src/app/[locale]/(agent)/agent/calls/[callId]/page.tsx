import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { callForMedia, mediaAccess, readTranscript, transcriptOf } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { TranscriptBlock } from '../TranscriptBlock';

export const generateMetadata = localizedTitle('agent.calls.media.pageTitle');

// Запись и расшифровка звонка (веха C7; ТЗ 19.11, 19.14, CH-49, CH-50; решение 0273). Только сотрудники линий.
// "Прослушать" ведёт на /api/calls/{id}/recording: перенаправление на АТС в новой вкладке, звук портал не проигрывает
// (CSP не расширяется). Номера клиента на странице нет. Настройки выключены: блоков нет, как в C6.

const ERRORS = new Set(['transcription_off', 'recording_off', 'transcriber_off', 'no_recording', 'not_found', 'forbidden', 'invalid_input']);
const duration = (s: number | null) => (s === null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

export default async function CallMediaPage({ params, searchParams }: { params: Promise<{ callId: string }>; searchParams: Promise<{ show?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin'] });
  const { callId } = await params;
  const query = await searchParams;
  const call = await callForMedia(staff, callId);
  if (!call) notFound();
  const t = await getTranslations('agent.calls');
  const d = await getDates();
  const access = await mediaAccess(staff);
  const source = { callId: call.callId };
  // Текст только по нажатию "Показать расшифровку": это открытие пишется в журнал аудита.
  const text = query.show === '1' && access.transcription ? await readTranscript(staff, source) : null;
  const transcript = text ?? (await transcriptOf(staff, source));
  return (
    <>
      <p className="text-sm">
        <Link href="/agent/calls" className="text-link underline-offset-2 hover:underline">
          {t('media.back')}
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{t('media.pageTitle')}</h1>
      {query.done === 'requested' && <Alert tone="success">{t('media.requested')}</Alert>}
      {query.error && ERRORS.has(query.error) && <Alert tone="danger">{t(`media.errors.${query.error}`)}</Alert>}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6" data-call-media={call.callId}>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm tablet:grid-cols-2">
            <dt className="text-secondary-foreground">{t('columns.time')}</dt>
            <dd>{d.dateTime(call.startedOn)}</dd>
            <dt className="text-secondary-foreground">{t('columns.direction')}</dt>
            <dd>{t(`direction.${call.direction}`)}</dd>
            <dt className="text-secondary-foreground">{t('columns.status')}</dt>
            <dd>{t(`status.${call.status}`)}</dd>
            {call.durationS !== null && (
              <>
                <dt className="text-secondary-foreground">{t('columns.duration')}</dt>
                <dd className="tabular-nums">{duration(call.durationS)}</dd>
              </>
            )}
            {call.ticketNumber && (
              <>
                <dt className="text-secondary-foreground">{t('columns.ticket')}</dt>
                <dd>
                  <Link href={`/agent/tickets/SUP-${call.ticketNumber}`} className="text-link underline-offset-2 hover:underline">
                    SUP-{call.ticketNumber}
                  </Link>
                </dd>
              </>
            )}
          </dl>
          {(access.recording || access.transcription) && (
            <section className="flex flex-col gap-2 border-t border-border pt-3" aria-labelledby="recording-title">
              <h2 id="recording-title" className="text-base font-semibold">
                {t('media.recording')}
              </h2>
              {!access.recording ? (
                <p className="text-sm text-muted-foreground">{t('media.recordingOff')}</p>
              ) : call.recording ? (
                <>
                  {/* Новая вкладка без адреса страницы портала: сайт АТС не узнаёт, откуда пришли. */}
                  <a href={`/api/calls/${call.callId}/recording`} target="_blank" rel="noopener noreferrer" className="self-start text-link underline-offset-2 hover:underline" data-call-listen="">
                    {t('media.listen')}
                  </a>
                  <p className="text-xs text-muted-foreground">{t('media.listenHint')}</p>
                  <p className="text-xs text-muted-foreground">{t('media.listenStale')}</p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t('media.noRecording')}</p>
              )}
            </section>
          )}
          {access.transcription && (
            <div className="border-t border-border pt-3">
              <TranscriptBlock source={source} href={`/agent/calls/${call.callId}`} access={access} transcript={transcript} text={text} available={access.recording && call.recording} />
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
