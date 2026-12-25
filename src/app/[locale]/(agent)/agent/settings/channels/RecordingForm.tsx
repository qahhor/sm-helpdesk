'use client';

import { ChannelHeading } from './ChannelHeading';
import { useActionState } from 'react';
import type { RecordingSettingsView } from '@/modules/hdh/api/recordings';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { CheckField, FormField } from '@/ui/components/form-field';
import type { SaveBarLabels } from '@/ui/components/SaveBarState';
import { SettingsForm, type SettingsOutcome } from '@/ui/components/SettingsForm';
import { type RecordingFormState, saveRecordingSettingsAction } from './actions';

// Форма записи и расшифровки (веха C7; HDH1, У2; решение 0600). Ответ действия, а не переход по адресу: после отказа
// (нет отметки о предупреждении, нет основания) флажки, основание, срок и узлы остаются введёнными. После сохранения
// страница обновляется, форма берёт сохранённые значения. Эталон образца "Форма настроек" (HDC2, У5): отказ, который
// относится к одному полю, пишется у этого поля, остальное над формой.

export type RecordingFormLabels = Record<
  | 'title'
  | 'text'
  | 'stateLine'
  | 'policy'
  | 'storage'
  | 'warning'
  | 'transcriberOff'
  | 'recording'
  | 'warningLabel'
  | 'warningHint'
  | 'transcription'
  | 'transcriptionHint'
  | 'voiceAuto'
  | 'voiceAutoHint'
  | 'reason'
  | 'reasonHint'
  | 'keepDays'
  | 'keepDaysHint'
  | 'hosts'
  | 'hostsHint'
  | 'save'
  | 'saved',
  string
> & { errors: Record<string, string>; saveBar: SaveBarLabels };

const START: RecordingFormState = {};

/** Отказы, которые человек исправляет в одном поле. */
const FIELD_OF: Record<string, 'recordingWarning' | 'reason'> = { warning_required: 'recordingWarning', reason_required: 'reason' };

export function RecordingForm({ settings, labels, initial }: { settings: RecordingSettingsView; labels: RecordingFormLabels; initial: { done: string | null; error: string | null } }) {
  const [state, action] = useActionState(saveRecordingSettingsAction, START);
  const v = state.values;
  const errorText = state.error ? (labels.errors[state.error] ?? labels.errors.invalid_input) : undefined;
  const wrongField = state.error ? FIELD_OF[state.error] : undefined;
  const errorAt = (field: 'recordingWarning' | 'reason') => (wrongField === field ? errorText : undefined);
  const outcome: SettingsOutcome = errorText
    ? { tone: 'danger', text: wrongField ? labels.errors.invalid_input! : errorText }
    : state.saved
      ? { tone: 'success', text: labels.saved }
      : initial.error
        ? { tone: 'danger', text: initial.error }
        : initial.done
          ? { tone: 'success', text: initial.done }
          : null;
  return (
    // Ключ по ответу: после отказа поля берут введённое, после сохранения сохранённое.
    <SettingsForm
      key={state.saved ?? (v ? JSON.stringify(state) : 'start')}
      action={action}
      outcome={outcome}
      saveLabel={labels.save}
      saveBar={labels.saveBar}
      data-recording-settings=""
    >
      <Card>
        <CardContent className="@container flex min-w-0 flex-col gap-3 pt-4">
          <ChannelHeading id="pbx-recording" tab="recording" title={labels.title} />
          <p className="text-sm text-secondary-foreground">{labels.text}</p>
          <p className="rounded-control bg-selected p-3 text-sm font-semibold text-selected-foreground" data-recording-state={settings.recording ? 'on' : 'off'}>
            {labels.stateLine}
          </p>
          <h3 className="border-t border-border pt-3 font-semibold">{labels.policy}</h3>
          <Alert tone="info" live={false}>
            {labels.warning}
          </Alert>
          {!settings.transcriber && <p className="text-sm text-muted-foreground">{labels.transcriberOff}</p>}
          <CheckField name="recording" label={labels.recording} defaultChecked={v ? v.recording : settings.recording} />
          {/* Отметка о голосовом предупреждении (веха CA, задача Б8; решение 0296, ответ 10): без неё запись не включается. */}
          {!settings.recording && (
            <CheckField
              name="recordingWarning"
              label={labels.warningLabel}
              hint={labels.warningHint}
              error={errorAt('recordingWarning')}
              defaultChecked={v?.recordingWarning ?? false}
              className="rounded-control border border-border bg-card-soft p-3"
              data-recording-warning=""
            />
          )}
          <CheckField name="transcription" label={labels.transcription} hint={labels.transcriptionHint} defaultChecked={v ? v.transcription : settings.transcription} />
          {/* Авто-расшифровка голосовых из каналов (VC1-3, решение 0443): включение с основанием, как расшифровка. */}
          <CheckField name="voiceAuto" label={labels.voiceAuto} hint={labels.voiceAutoHint} defaultChecked={v ? v.voiceAuto : settings.voiceAuto} data-voice-auto="" />
          <FormField name="reason" label={labels.reason} hint={labels.reasonHint} error={errorAt('reason')} maxLength={300} defaultValue={v?.reason} />
          <h3 className="border-t border-border pt-3 font-semibold">{labels.storage}</h3>
          <div className="grid min-w-0 gap-3 @xl:grid-cols-3">
            <FormField
              name="keepDays"
              label={labels.keepDays}
              hint={labels.keepDaysHint}
              inputMode="numeric"
              maxLength={4}
              inputClassName="w-32"
              defaultValue={v?.keepDays ?? String(settings.keepDays)}
            />
            <FormField
              name="hosts"
              label={labels.hosts}
              hint={labels.hostsHint}
              maxLength={1000}
              defaultValue={v?.hosts ?? settings.hosts.join(', ')}
              className="@xl:col-span-2"
            />
          </div>
        </CardContent>
      </Card>
    </SettingsForm>
  );
}
