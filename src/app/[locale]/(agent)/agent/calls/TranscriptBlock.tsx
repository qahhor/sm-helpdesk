import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { MediaAccess, TranscriptText } from '@/modules/hdh/api/recordings';
import { Alert } from '@/ui/components/alert';

import { StatusLabel } from '@/ui/components/StatusLabel';
import { rateTranscriptAction, transcribeAction } from './media-actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TranscriptRefresh } from './TranscriptRefresh';

// Блок "Расшифровка" (веха C7; ТЗ 19.11, CH-50, CH-30; решение 0273): состояние, кнопка "Расшифровать" и текст по
// нажатию "Показать расшифровку". Текст приходит только в ответе страницы с show=1, и это открытие пишется в журнал
// аудита; без него на странице только состояние. Текст и итог всегда с пометкой "машинная". Серверный компонент.

type Props = {
  source: { callId: string } | { attachmentId: string };
  /** Адрес страницы без параметров: для ссылок "Показать" и "Скрыть". */
  href: string;
  access: MediaAccess;
  /** Расшифровка: состояние без текста, или с текстом, если сотрудник нажал "Показать". */
  transcript: { state: TranscriptText['state']; failure: TranscriptText['failure'] } | null;
  text: TranscriptText | null;
  /** Источник доступен для расшифровки: у звонка есть запись, вложение - чистый звук. */
  available: boolean;
};

const duration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export async function TranscriptBlock({ source, href, access, transcript, text, available }: Props) {
  const t = await getTranslations('agent.calls.media');
  const canRequest = access.transcription && access.transcriber && available && (!transcript || transcript.state === 'failed');
  const hidden = 'callId' in source ? { name: 'callId', value: source.callId } : { name: 'attachmentId', value: source.attachmentId };
  return (
    <section className="flex flex-col gap-3" aria-labelledby="transcript-title" data-transcript-block={transcript?.state ?? 'none'}>
      <h2 id="transcript-title" className="text-base font-semibold">
        {t('transcript')}
      </h2>
      {!access.transcriber && access.transcription && <p className="text-sm text-muted-foreground">{t('transcriberOff')}</p>}
      {transcript?.state === 'pending' && (
        <>
          {/* Опрос раз в 10 секунд, пока готовится (HDH1, У10): сотруднику не нужно обновлять страницу самому. */}
          <p className="text-sm text-secondary-foreground" data-transcript-pending="">
            {t('pending')}
          </p>
          <TranscriptRefresh />
        </>
      )}
      {transcript?.state === 'failed' && transcript.failure && <Alert tone="danger">{t(`failed.${transcript.failure}`)}</Alert>}
      {canRequest && (
        <form action={transcribeAction} className="flex flex-col gap-1">
          <input type="hidden" name={hidden.name} value={hidden.value} />
          <SubmitButton variant="secondary" size="small" className="self-start">
            {transcript?.state === 'failed' ? t('retry') : t('transcribe')}
          </SubmitButton>
          <p className="text-xs text-muted-foreground">{t('transcribeHint')}</p>
        </form>
      )}
      {transcript?.state === 'done' && !text && (
        <p className="flex flex-col gap-1">
          {/* Без предзагрузки: открытие текста пишется в журнал аудита, предзагрузка ссылки записала бы чтение без нажатия (проверка C7, И11). */}
          <Link href={`${href}?show=1`} prefetch={false} className="self-start text-link underline-offset-2 hover:underline" data-transcript-show="">
            {t('show')}
          </Link>
          <span className="text-xs text-muted-foreground">{t('showHint')}</span>
        </p>
      )}
      {text?.state === 'done' && (
        <article className="flex flex-col gap-2 rounded-control border border-border bg-card-soft p-3" data-transcript-text="">
          <p className="flex flex-wrap items-center gap-2">
            <StatusLabel tone="orange">{t('machine')}</StatusLabel>
            {text.language && <span className="text-xs text-secondary-foreground">{t('language', { language: text.language.toUpperCase() })}</span>}
            {text.durationS !== null && <span className="text-xs text-secondary-foreground">{t('duration', { duration: duration(text.durationS) })}</span>}
          </p>
          {text.summary && (
            <div className="flex flex-col gap-1" data-transcript-summary="">
              <StatusLabel tone="gray">{t('machineSummary')}</StatusLabel>
              <p className="whitespace-pre-wrap break-words">{text.summary}</p>
            </div>
          )}
          {text.text ? <p className="whitespace-pre-wrap break-words">{text.text}</p> : <p className="text-sm text-muted-foreground">{t('emptyText')}</p>}
          {/* Отметка качества (VC1-2, решение 0442): по отметкам за период видно, годится ли сервис. */}
          <form action={rateTranscriptAction} className="flex flex-wrap items-center gap-2" data-transcript-quality={text.quality ?? 'none'}>
            <input type="hidden" name={hidden.name} value={hidden.value} />
            <span className="text-sm text-secondary-foreground">{t('quality.question')}</span>
            <SubmitButton name="quality" value="good" variant={text.quality === 'good' ? 'primary' : 'secondary'} size="small" aria-pressed={text.quality === 'good'}>
              {t('quality.good')}
            </SubmitButton>
            <SubmitButton name="quality" value="poor" variant={text.quality === 'poor' ? 'primary' : 'secondary'} size="small" aria-pressed={text.quality === 'poor'}>
              {t('quality.poor')}
            </SubmitButton>
          </form>
          <Link href={href} className="self-start text-sm text-link underline-offset-2 hover:underline">
            {t('hide')}
          </Link>
        </article>
      )}
    </section>
  );
}
