'use client';

import { ChannelHeading } from './ChannelHeading';
import { useActionState } from 'react';
import type { RecordingSettingsView } from '@/modules/hdh/api/recordings';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SaveBar } from '@/ui/components/SaveBar';
import type { SaveBarLabels } from '@/ui/components/SaveBarState';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { type RecordingFormState, saveRecordingSettingsAction } from './actions';

// Форма записи и расшифровки (веха C7; HDH1, У2; решение 0600). Ответ действия, а не переход по адресу: после отказа
// (нет отметки о предупреждении, нет основания) флажки, основание, срок и узлы остаются введёнными. После сохранения
// страница обновляется, форма берёт сохранённые значения.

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

export function RecordingForm({ settings, labels, initial }: { settings: RecordingSettingsView; labels: RecordingFormLabels; initial: { done: string | null; error: string | null } }) {
  const [state, action] = useActionState(saveRecordingSettingsAction, START);
  const v = state.values;
  const message = state.error ? (labels.errors[state.error] ?? labels.errors.invalid_input) : state.saved ? labels.saved : null;
  return (
    // Ключ по ответу: после отказа поля берут введённое, после сохранения сохранённое.
    <form key={state.saved ?? (v ? JSON.stringify(state) : 'start')} action={action} className="flex flex-col gap-4" data-recording-settings="">
      <Card>
        <CardContent className="@container flex min-w-0 flex-col gap-3 pt-4">
          <ChannelHeading id="pbx-recording" tab="recording" title={labels.title} />
          {message ? <Alert tone={state.error ? 'danger' : 'success'}>{message}</Alert> : null}
          {!message && initial.done && <Alert tone="success">{initial.done}</Alert>}
          {!message && initial.error && <Alert tone="danger">{initial.error}</Alert>}
          <p className="text-sm text-secondary-foreground">{labels.text}</p>
          <p className="rounded-control bg-selected p-3 text-sm font-semibold text-selected-foreground" data-recording-state={settings.recording ? 'on' : 'off'}>
            {labels.stateLine}
          </p>
          <h3 className="border-t border-border pt-3 font-semibold">{labels.policy}</h3>
          <Alert tone="info" live={false}>
            {labels.warning}
          </Alert>
          {!settings.transcriber && <p className="text-sm text-muted-foreground">{labels.transcriberOff}</p>}
          <label className="inline-flex min-h-control items-center gap-3 text-sm font-medium">
            <Checkbox name="recording" defaultChecked={v ? v.recording : settings.recording} />
            {labels.recording}
          </label>
          {/* Отметка о голосовом предупреждении (веха CA, задача Б8; решение 0296, ответ 10): без неё запись не включается. */}
          {!settings.recording && (
            <div className="flex flex-col gap-1 rounded-control border border-border bg-card-soft p-3" data-recording-warning="">
              <label className="inline-flex min-h-control items-center gap-3 text-sm font-medium">
                <Checkbox name="recordingWarning" defaultChecked={v?.recordingWarning ?? false} aria-describedby="rec-warning-hint" />
                {labels.warningLabel}
              </label>
              <p id="rec-warning-hint" className="text-xs text-muted-foreground">
                {labels.warningHint}
              </p>
            </div>
          )}
          <label className="inline-flex min-h-control items-center gap-3 text-sm font-medium">
            <Checkbox name="transcription" defaultChecked={v ? v.transcription : settings.transcription} aria-describedby="rec-transcription-hint" />
            {labels.transcription}
          </label>
          <p id="rec-transcription-hint" className="text-xs text-muted-foreground">
            {labels.transcriptionHint}
          </p>
          {/* Авто-расшифровка голосовых из каналов (VC1-3, решение 0443): включение с основанием, как расшифровка. */}
          <label className="inline-flex min-h-control items-center gap-3 text-sm font-medium">
            <Checkbox name="voiceAuto" defaultChecked={v ? v.voiceAuto : settings.voiceAuto} aria-describedby="rec-voice-auto-hint" data-voice-auto="" />
            {labels.voiceAuto}
          </label>
          <p id="rec-voice-auto-hint" className="text-xs text-muted-foreground">
            {labels.voiceAutoHint}
          </p>
          <div className="flex flex-col gap-1">
            <Label htmlFor="rec-reason">{labels.reason}</Label>
            <Input id="rec-reason" name="reason" maxLength={300} defaultValue={v?.reason} aria-describedby="rec-reason-hint" />
            <p id="rec-reason-hint" className="text-xs text-muted-foreground">
              {labels.reasonHint}
            </p>
          </div>
          <h3 className="border-t border-border pt-3 font-semibold">{labels.storage}</h3>
          <div className="grid min-w-0 gap-3 @xl:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="rec-keep">{labels.keepDays}</Label>
            <Input id="rec-keep" name="keepDays" inputMode="numeric" maxLength={4} className="w-32" defaultValue={v?.keepDays ?? String(settings.keepDays)} aria-describedby="rec-keep-hint" />
            <p id="rec-keep-hint" className="text-xs text-muted-foreground">
              {labels.keepDaysHint}
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-1 @xl:col-span-2">
            <Label htmlFor="rec-hosts">{labels.hosts}</Label>
            <Input id="rec-hosts" name="hosts" maxLength={1000} defaultValue={v?.hosts ?? settings.hosts.join(', ')} aria-describedby="rec-hosts-hint" />
            <p id="rec-hosts-hint" className="text-xs text-muted-foreground">
              {labels.hostsHint}
            </p>
          </div>
          </div>
        </CardContent>
      </Card>
      <SaveBar labels={labels.saveBar}>
        <SubmitButton>{labels.save}</SubmitButton>
      </SaveBar>
    </form>
  );
}
