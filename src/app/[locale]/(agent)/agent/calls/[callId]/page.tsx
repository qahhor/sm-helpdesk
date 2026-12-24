import { notFound } from 'next/navigation';
import { ContactPanel } from '../../contacts/ContactPanel';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import { callForMedia, mediaAccess, readTranscript, transcriptOf } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { InfoList } from '@/ui/components/InfoList';
import { RecordPage } from '@/ui/components/RecordPage';
import { SectionCard } from '@/ui/components/SectionCard';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TicketRef } from '@/ui/components/TicketRef';
import { callDuration } from '../journal';
import { TranscriptBlock } from '../TranscriptBlock';

export const generateMetadata = localizedTitle('agent.calls.media.pageTitle');

// Запись и расшифровка звонка (веха C7; ТЗ 19.11, 19.14, CH-49, CH-50; решение 0273). Только сотрудники линий.
// "Прослушать" ведёт на /api/calls/{id}/recording: перенаправление на АТС в новой вкладке, звук портал не проигрывает
// (CSP не расширяется). Номера клиента на странице нет. Настройки выключены: блоков нет, как в C6. Шаблон RecordPage
// (решение 0306): запись и расшифровка слева, сведения о звонке справа, путь "Работа / Звонки / время звонка".

const ERRORS = new Set(['transcription_off', 'recording_off', 'transcriber_off', 'no_recording', 'not_found', 'forbidden', 'invalid_input']);

export default async function CallMediaPage({ params, searchParams }: { params: Promise<{ callId: string }>; searchParams: Promise<{ show?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const { callId } = await params;
  const query = await searchParams;
  const call = await callForMedia(staff, callId);
  if (!call) notFound();
  const t = await getTranslations('agent.calls');
  const a = await getTranslations('agent');
  const d = await getDates();
  const access = await mediaAccess(staff);
  const source = { callId: call.callId };
  // Текст только по нажатию "Показать расшифровку": это открытие пишется в журнал аудита.
  const text = query.show === '1' && access.transcription ? await readTranscript(staff, source) : null;
  const transcript = text ?? (await transcriptOf(staff, source));
  return (
    <RecordPage
      title={t('media.pageTitle')}
      breadcrumbs={[{ label: a('nav.groups.work') }, { label: t('title'), href: '/agent/calls' }, { label: d.dateTime(call.startedOn) }]}
      breadcrumbsLabel={a('breadcrumbs')}
      labels={
        <>
          <StatusLabel tone="gray">{t(`direction.${call.direction}`)}</StatusLabel>
          <StatusLabel tone={call.status === 'missed' ? 'orange' : call.status === 'ended' ? 'green' : 'blue'}>
            {call.status === 'missed' && call.direction === 'out' ? t('journal.missedOut') : t(`status.${call.status}`)}
          </StatusLabel>
        </>
      }
      notices={
        <>
          {query.done === 'requested' && <Alert tone="success">{t('media.requested')}</Alert>}
          {query.done === 'rated' && <Alert tone="success">{t('media.rated')}</Alert>}
          {query.error && ERRORS.has(query.error) && <Alert tone="danger">{t(`media.errors.${query.error}`)}</Alert>}
        </>
      }
      asideLabel={t('media.details')}
      aside={
        <SectionCard title={t('media.details')}>
          <InfoList
            items={[
              { label: t('columns.time'), value: d.dateTime(call.startedOn) },
              { label: t('columns.direction'), value: t(`direction.${call.direction}`) },
              { label: t('columns.status'), value: call.status === 'missed' && call.direction === 'out' ? t('journal.missedOut') : t(`status.${call.status}`) },
              { label: t('columns.duration'), value: call.durationS !== null ? <span className="tabular-nums">{callDuration(call.durationS)}</span> : null },
              { label: t('columns.ticket'), value: call.ticketNumber ? <TicketRef number={call.ticketNumber} /> : null },
            ]}
          />
        </SectionCard>
      }
    >
      <div className="flex flex-col gap-4" data-call-media={call.callId}>
        {call.contactOrgId&&<ContactPanel staff={staff} orgId={call.contactOrgId} callId={call.callId}/>}
        {(access.recording || access.transcription) && (
          <SectionCard title={t('media.recording')}>
            {!access.recording ? (
              <p className="text-sm text-muted-foreground">{t('media.recordingOff')}</p>
            ) : call.recording ? (
              <div className="flex flex-col gap-2">
                {/* Новая вкладка без адреса страницы портала: сайт АТС не узнаёт, откуда пришли. */}
                <a href={`/api/calls/${call.callId}/recording`} target="_blank" rel="noopener noreferrer" className="self-start text-link underline-offset-2 hover:underline" data-call-listen="">
                  {t('media.listen')}
                </a>
                <p className="text-xs text-muted-foreground">{t('media.listenHint')}</p>
                <p className="text-xs text-muted-foreground">{t('media.listenStale')}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('media.noRecording')}</p>
            )}
          </SectionCard>
        )}
        {access.transcription && (
          // У блока расшифровки свой заголовок раздела.
          <Card className="p-4">
            <TranscriptBlock source={source} href={`/agent/calls/${call.callId}`} access={access} transcript={transcript} text={text} available={access.recording && call.recording} />
          </Card>
        )}
        {!access.recording && !access.transcription && <p className="text-sm text-muted-foreground">{t('media.off')}</p>}
      </div>
    </RecordPage>
  );
}
