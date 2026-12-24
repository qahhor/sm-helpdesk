import { getTranslations } from 'next-intl/server';
import { recordingSettings } from '@/modules/hdh/api/recordings';
import type { StaffContext } from '@/modules/hdu/api';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { RecordingForm } from './RecordingForm';

// Запись и расшифровка на вкладке "Запись разговоров" экрана каналов (веха C7; ТЗ 19.11, 19.14 "Телефония: запись выкл."; план C7, решение 1;
// ответы владельца 0272, пункты 1, 2, 5; решение 0296, пункт 10; решение 0273). Обе настройки по умолчанию выключены,
// включает администратор со свежим входом и основанием (номер и дата заключения юриста). Напоминание: предупреждение о
// записи в начале звонка проигрывает АТС, его настраивает руководитель отдела поддержки. Только администратор. Одна
// форма с полосой "Сохранить" (решение 0305); итог и ошибка сохранения выводятся здесь же, у якоря #pbx-recording.

/** Ошибки сохранения записи, которые форма показывает своим текстом (HDH1, У2). */
const RECORDING_ERRORS = ['forbidden', 'stale_session', 'invalid_input', 'reason_required', 'warning_required', 'pbx_off'] as const;

export async function RecordingSection({ staff, done, error }: { staff: StaffContext; done: string | null; error: string | null }) {
  const t = await getTranslations('agent.settings.channels.telephony.recording');
  const w = await getTranslations('agent.settings.channels.telephony.recordingWarning');
  const c = await getTranslations('agent.settings.channels');
  const settings = await recordingSettings(staff);
  return (
    <section aria-labelledby="pbx-recording" data-recording-section="">
      <RecordingForm
        settings={settings}
        initial={{ done, error }}
        labels={{
          title: t('title'),
          policy: c('ui.policy'),
          storage: c('ui.storage'),
          text: t('text'),
          stateLine: `${t('stateRecording', { state: t(settings.recording ? 'on' : 'off') })} ${t('stateTranscription', { state: t(settings.transcription ? 'on' : 'off') })}`,
          warning: t('warning'),
          transcriberOff: t('transcriberOff'),
          recording: t('recording'),
          warningLabel: w('label'),
          warningHint: w('hint'),
          transcription: t('transcription'),
          transcriptionHint: t('transcriptionHint'),
          voiceAuto: t('voiceAuto'),
          voiceAutoHint: t('voiceAutoHint'),
          reason: t('reason'),
          reasonHint: t('reasonHint'),
          keepDays: t('keepDays'),
          keepDaysHint: t('keepDaysHint'),
          hosts: t('hosts'),
          hostsHint: t('hostsHint'),
          save: t('save'),
          saved: c('done.recording'),
          errors: Object.fromEntries(RECORDING_ERRORS.map((code) => [code, c(`errors.${code}`)])),
          saveBar: await saveBarLabels(),
        }}
      />
    </section>
  );
}
