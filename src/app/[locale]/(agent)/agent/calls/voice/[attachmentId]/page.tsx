import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { mediaAccess, readTranscript, transcriptOf, voiceForMedia } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { TranscriptBlock } from '../../TranscriptBlock';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.calls.media.voiceTitle');

// Расшифровка голосового сообщения клиента (веха C7; ТЗ CH-30, CH-50; решение 0273): вложение обращения из Telegram
// или WhatsApp. Только сотрудники линий; сам файл открывается обычной ссылкой вложения в обращении. Текст по нажатию
// "Показать расшифровку", каждое открытие в журнале аудита.

const ERRORS = new Set(['transcription_off', 'transcriber_off', 'no_recording', 'not_found', 'forbidden', 'invalid_input']);

export default async function VoiceTranscriptPage({ params, searchParams }: { params: Promise<{ attachmentId: string }>; searchParams: Promise<{ show?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const { attachmentId } = await params;
  const query = await searchParams;
  const voice = await voiceForMedia(staff, attachmentId);
  if (!voice) notFound();
  const t = await getTranslations('agent.calls.media');
  const access = await mediaAccess(staff);
  const source = { attachmentId: voice.attachmentId };
  const text = query.show === '1' && access.transcription ? await readTranscript(staff, source) : null;
  const transcript = text ?? (await transcriptOf(staff, source));
  return (
    <>
      {voice.ticketNumber && (
        <p className="text-sm">
          <Link href={ticketPath(voice.ticketNumber)} className="text-link underline-offset-2 hover:underline">
            {t('backToTicket', { number: formatTicketRef(voice.ticketNumber) })}
          </Link>
        </p>
      )}
      <PageTitle>{t('voiceTitle')}</PageTitle>
      {query.done === 'requested' && <Alert tone="success">{t('requested')}</Alert>}
      {query.done === 'rated' && <Alert tone="success">{t('rated')}</Alert>}
      {/* "Не найдено" здесь о голосовом сообщении, а не о звонке (проверка C7, И9). */}
      {query.error && ERRORS.has(query.error) && <Alert tone="danger">{t(query.error === 'not_found' ? 'errors.voiceNotFound' : `errors.${query.error}`)}</Alert>}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6" data-voice-media={voice.attachmentId}>
          {/* Плеер (VC1-1, решение 0441): файл по проверке прав и ссылке хранилища на 60 секунд. */}
          <audio controls preload="none" src={`/api/attachments/${voice.attachmentId}?inline=1`} className="w-full max-w-md" aria-label={t('player')} data-voice-player="">
            <track kind="captions" />
          </audio>
          <p>
            <a href={`/api/attachments/${voice.attachmentId}`} className="text-link underline-offset-2 hover:underline">
              {t('openFile')}
            </a>
          </p>
          {access.transcription ? (
            <TranscriptBlock source={source} href={`/agent/calls/voice/${voice.attachmentId}`} access={access} transcript={transcript} text={text} available />
          ) : (
            <p className="text-sm text-muted-foreground">{t('failed.disabled')}</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
