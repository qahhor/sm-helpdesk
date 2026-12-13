import { getTranslations } from 'next-intl/server';
import { recordingSettings } from '@/modules/hdh/api/recordings';
import type { StaffContext } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SaveBar } from '@/ui/components/SaveBar';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { saveRecordingSettingsAction } from './actions';

// Запись и расшифровка на вкладке "Запись разговоров" экрана каналов (веха C7; ТЗ 19.11, 19.14 "Телефония: запись выкл."; план C7, решение 1;
// ответы владельца 0272, пункты 1, 2, 5; решение 0296, пункт 10; решение 0273). Обе настройки по умолчанию выключены,
// включает администратор со свежим входом и основанием (номер и дата заключения юриста). Напоминание: предупреждение о
// записи в начале звонка проигрывает АТС, его настраивает руководитель отдела поддержки. Только администратор. Одна
// форма с полосой "Сохранить" (решение 0305); итог и ошибка сохранения выводятся здесь же, у якоря #pbx-recording.

export async function RecordingSection({ staff, done, error }: { staff: StaffContext; done: string | null; error: string | null }) {
  const t = await getTranslations('agent.settings.channels.telephony.recording');
  const w = await getTranslations('agent.settings.channels.telephony.recordingWarning');
  const settings = await recordingSettings(staff);
  return (
    <section aria-labelledby="pbx-recording" data-recording-section="">
      <form action={saveRecordingSettingsAction} className="flex flex-col gap-4" data-recording-settings="">
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6">
            <h2 id="pbx-recording" className="text-base font-semibold">
              {t('title')}
            </h2>
            {done && <Alert tone="success">{done}</Alert>}
            {error && <Alert tone="danger">{error}</Alert>}
            <p className="text-sm text-secondary-foreground">{t('text')}</p>
            <p className="text-sm" data-recording-state={settings.recording ? 'on' : 'off'}>
              {t('stateRecording', { state: t(settings.recording ? 'on' : 'off') })} {t('stateTranscription', { state: t(settings.transcription ? 'on' : 'off') })}
            </p>
            <Alert tone="info" live={false}>
              {t('warning')}
            </Alert>
            {!settings.transcriber && <p className="text-sm text-muted-foreground">{t('transcriberOff')}</p>}
            <label className="inline-flex min-h-control items-center gap-3 text-sm">
              <input type="checkbox" name="recording" defaultChecked={settings.recording} className="size-5 accent-primary" />
              {t('recording')}
            </label>
            {/* Отметка о голосовом предупреждении (веха CA, задача Б8; решение 0296, ответ 10): без неё запись не включается. */}
            {!settings.recording && (
              <div className="flex flex-col gap-1" data-recording-warning="">
                <label className="inline-flex min-h-control items-center gap-3 text-sm">
                  <input type="checkbox" name="recordingWarning" aria-describedby="rec-warning-hint" className="size-5 accent-primary" />
                  {w('label')}
                </label>
                <p id="rec-warning-hint" className="text-xs text-muted-foreground">
                  {w('hint')}
                </p>
              </div>
            )}
            <label className="inline-flex min-h-control items-center gap-3 text-sm">
              <input type="checkbox" name="transcription" defaultChecked={settings.transcription} aria-describedby="rec-transcription-hint" className="size-5 accent-primary" />
              {t('transcription')}
            </label>
            <p id="rec-transcription-hint" className="text-xs text-muted-foreground">
              {t('transcriptionHint')}
            </p>
            {/* Авто-расшифровка голосовых из каналов (VC1-3, решение 0443): включение с основанием, как расшифровка. */}
            <label className="inline-flex min-h-control items-center gap-3 text-sm">
              <input type="checkbox" name="voiceAuto" defaultChecked={settings.voiceAuto} aria-describedby="rec-voice-auto-hint" className="size-5 accent-primary" data-voice-auto="" />
              {t('voiceAuto')}
            </label>
            <p id="rec-voice-auto-hint" className="text-xs text-muted-foreground">
              {t('voiceAutoHint')}
            </p>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rec-reason">{t('reason')}</Label>
              <Input id="rec-reason" name="reason" maxLength={300} aria-describedby="rec-reason-hint" />
              <p id="rec-reason-hint" className="text-xs text-muted-foreground">
                {t('reasonHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rec-keep">{t('keepDays')}</Label>
              <Input id="rec-keep" name="keepDays" inputMode="numeric" maxLength={4} className="w-32" defaultValue={String(settings.keepDays)} aria-describedby="rec-keep-hint" />
              <p id="rec-keep-hint" className="text-xs text-muted-foreground">
                {t('keepDaysHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rec-hosts">{t('hosts')}</Label>
              <Input id="rec-hosts" name="hosts" maxLength={1000} defaultValue={settings.hosts.join(', ')} aria-describedby="rec-hosts-hint" />
              <p id="rec-hosts-hint" className="text-xs text-muted-foreground">
                {t('hostsHint')}
              </p>
            </div>
          </CardContent>
        </Card>
        <SaveBar labels={await saveBarLabels()}>
          <SubmitButton>{t('save')}</SubmitButton>
        </SaveBar>
      </form>
    </section>
  );
}
