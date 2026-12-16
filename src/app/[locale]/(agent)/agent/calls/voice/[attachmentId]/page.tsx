import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { mediaAccess, readTranscript, transcriptOf, voiceForMedia } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { InfoList } from '@/ui/components/InfoList';
import { RecordPage } from '@/ui/components/RecordPage';
import { SectionCard } from '@/ui/components/SectionCard';
import { TicketRef } from '@/ui/components/TicketRef';
import { TranscriptBlock } from '../../TranscriptBlock';

export const generateMetadata = localizedTitle('agent.calls.media.voiceTitle');

// Расшифровка голосового сообщения клиента (веха C7; ТЗ CH-30, CH-50; решение 0273): вложение обращения из Telegram
// или WhatsApp. Только сотрудники линий; сам файл открывается обычной ссылкой вложения в обращении. Текст по нажатию
// "Показать расшифровку", каждое открытие в журнале аудита. Шаблон RecordPage, как у страницы звонка (HDH1, Д5):
// путь "Работа / Звонки / Голосовое сообщение", плеер и расшифровка слева, обращение справа.

const ERRORS = new Set(['transcription_off', 'transcriber_off', 'no_recording', 'not_found', 'forbidden', 'invalid_input']);

export default async function VoiceTranscriptPage({ params, searchParams }: { params: Promise<{ attachmentId: string }>; searchParams: Promise<{ show?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const { attachmentId } = await params;
  const query = await searchParams;
  const voice = await voiceForMedia(staff, attachmentId);
  if (!voice) notFound();
  const t = await getTranslations('agent.calls');
  const a = await getTranslations('agent');
  const access = await mediaAccess(staff);
  const source = { attachmentId: voice.attachmentId };
  const text = query.show === '1' && access.transcription ? await readTranscript(staff, source) : null;
  const transcript = text ?? (await transcriptOf(staff, source));
  return (
    <RecordPage
      title={t('media.voiceTitle')}
      breadcrumbs={[{ label: a('nav.groups.work') }, { label: t('title'), href: '/agent/calls' }, { label: t('media.voiceCrumb') }]}
      breadcrumbsLabel={a('breadcrumbs')}
      notices={
        <>
          {query.done === 'requested' && <Alert tone="success">{t('media.requested')}</Alert>}
          {query.done === 'rated' && <Alert tone="success">{t('media.rated')}</Alert>}
          {/* "Не найдено" здесь о голосовом сообщении, а не о звонке (проверка C7, И9). */}
          {query.error && ERRORS.has(query.error) && <Alert tone="danger">{t(query.error === 'not_found' ? 'media.errors.voiceNotFound' : `media.errors.${query.error}`)}</Alert>}
        </>
      }
      asideLabel={t('media.voiceDetails')}
      aside={
        <SectionCard title={t('media.voiceDetails')}>
          <InfoList items={[{ label: t('columns.ticket'), value: voice.ticketNumber ? <TicketRef number={voice.ticketNumber} /> : null }]} />
        </SectionCard>
      }
    >
      <div className="flex flex-col gap-4" data-voice-media={voice.attachmentId}>
        <SectionCard title={t('media.voiceCrumb')}>
          {/* Плеер (VC1-1, решение 0441): файл по проверке прав и ссылке хранилища на 60 секунд. */}
          <audio controls preload="none" src={`/api/attachments/${voice.attachmentId}?inline=1`} className="w-full max-w-md" aria-label={t('media.player')} data-voice-player="">
            <track kind="captions" />
          </audio>
          <p>
            <a href={`/api/attachments/${voice.attachmentId}`} className="text-link underline-offset-2 hover:underline">
              {t('media.openFile')}
            </a>
          </p>
        </SectionCard>
        {access.transcription ? (
          // У блока расшифровки свой заголовок раздела, как на странице звонка.
          <Card className="p-4">
            <TranscriptBlock source={source} href={`/agent/calls/voice/${voice.attachmentId}`} access={access} transcript={transcript} text={text} available />
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">{t('media.failed.disabled')}</p>
        )}
      </div>
    </RecordPage>
  );
}
