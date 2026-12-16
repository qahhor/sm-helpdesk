'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/ui/components/button';
import type { Recorder, Recording } from './voice-recorder';

// Голосовое в чате сайта после передачи сотруднику (план VC1, шаг VC1-4, решение 0444). Кнопка видна, только если
// браузер умеет записывать звук. Перед первой записью в сессии посетитель видит, кто получит голос, и сам нажимает
// "Записать": до этого микрофон не запрашивается. Запись до 2 минут, перед отправкой её можно прослушать и удалить.
// Код записи грузится по нажатию (бюджет первого экрана клиента 170 КБ).

export type VoiceLabels = {
  record: string;
  consent: string;
  allow: string;
  cancel: string;
  recording: string;
  stop: string;
  send: string;
  remove: string;
  preview: string;
  denied: string;
  failed: string;
  tooLarge: string;
  sent: string;
  /** Объявление диктору: запись началась (HDH1, У12). */
  started: string;
  /** Объявление диктору: запись остановлена. */
  stopped: string;
};

const MAX_MS = 120_000;
/** Чуть меньше предела сервера 1,5 МБ: последний кусок записи приходит после остановки. */
const MAX_BYTES = 1_400_000;
const CONSENT_KEY = 'hub:site-chat:voice-consent';

type Step = { kind: 'idle' } | { kind: 'consent' } | { kind: 'recording'; ms: number } | { kind: 'preview'; recording: Recording; url: string } | { kind: 'sending'; recording: Recording; url: string };

const supported = () => typeof window !== 'undefined' && 'MediaRecorder' in window && Boolean(navigator.mediaDevices?.getUserMedia);
const noop = () => () => {};

function consented(): boolean {
  try {
    return window.sessionStorage.getItem(CONSENT_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberConsent(): void {
  try {
    window.sessionStorage.setItem(CONSENT_KEY, '1');
  } catch {
    // Хранилище недоступно в рамке: согласие спросится снова при следующей записи.
  }
}

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function VoiceButton({ labels, request, onSent }: { labels: VoiceLabels; request: (path: string, init?: RequestInit) => Promise<Response>; onSent: () => void }) {
  const canRecord = useSyncExternalStore(noop, supported, () => false);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [error, setError] = useState<string | null>(null);
  // Начало и конец записи объявляются один раз вежливой живой областью; таймер скрыт от диктора (HDH1, У12).
  const [announce, setAnnounce] = useState<'started' | 'stopped' | null>(null);
  const recorder = useRef<Recorder | null>(null);
  const url = step.kind === 'preview' || step.kind === 'sending' ? step.url : null;

  useEffect(() => () => recorder.current?.cancel(), []);
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url]);

  if (!canRecord) return null;

  async function record() {
    rememberConsent();
    setError(null);
    setAnnounce(null);
    setStep({ kind: 'recording', ms: 0 });
    try {
      const { startRecording } = await import('./voice-recorder');
      recorder.current = await startRecording({
        maxMs: MAX_MS,
        maxBytes: MAX_BYTES,
        onTick: (ms) => setStep((current) => (current.kind === 'recording' ? { kind: 'recording', ms } : current)),
        onDone: (recording) => {
          recorder.current = null;
          setAnnounce('stopped');
          setStep(recording ? { kind: 'preview', recording, url: URL.createObjectURL(recording.blob) } : { kind: 'idle' });
        },
      });
      setAnnounce((current) => current ?? 'started');
    } catch {
      // Посетитель запретил микрофон или его нет.
      setError(labels.denied);
      setStep({ kind: 'idle' });
    }
  }

  async function send(recording: Recording, objectUrl: string) {
    setStep({ kind: 'sending', recording, url: objectUrl });
    const response = await request('/api/chat/visitor-voice', { method: 'POST', headers: { 'content-type': recording.mime }, body: recording.blob }).catch(() => null);
    if (response?.ok) {
      setStep({ kind: 'idle' });
      onSent();
      return;
    }
    setError(response?.status === 413 ? labels.tooLarge : labels.failed);
    setStep({ kind: 'preview', recording, url: objectUrl });
  }

  return (
    <div className="flex flex-col gap-2" data-site-chat-voice={step.kind}>
      {/* Живая область стоит на странице всегда: текст, вставленный вместе с областью, диктор может пропустить. */}
      <p role="status" aria-live="polite" className="sr-only" data-site-chat-voice-announce="">
        {announce === 'started' ? labels.started : announce === 'stopped' ? labels.stopped : ''}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive-on-bg">
          {error}
        </p>
      )}
      {step.kind === 'idle' && (
        <div>
          <Button type="button" variant="secondary" onClick={() => (consented() ? void record() : setStep({ kind: 'consent' }))}>
            {labels.record}
          </Button>
        </div>
      )}
      {step.kind === 'consent' && (
        <div className="flex flex-col gap-2 rounded-card bg-card-soft p-3 text-sm">
          <p>{labels.consent}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void record()}>
              {labels.allow}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setStep({ kind: 'idle' })}>
              {labels.cancel}
            </Button>
          </div>
        </div>
      )}
      {step.kind === 'recording' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span aria-hidden="true" className="tabular-nums">
            {labels.recording.replace('{time}', clock(step.ms))}
          </span>
          <Button type="button" onClick={() => recorder.current?.stop()}>
            {labels.stop}
          </Button>
        </div>
      )}
      {(step.kind === 'preview' || step.kind === 'sending') && (
        <div className="flex flex-col gap-2">
          <audio controls src={step.url} aria-label={labels.preview} className="w-full">
            <track kind="captions" />
          </audio>
          <div className="flex flex-wrap gap-2">
            <Button type="button" aria-disabled={step.kind === 'sending'} onClick={() => step.kind === 'preview' && void send(step.recording, step.url)}>
              {labels.send}
            </Button>
            <Button type="button" variant="secondary" disabled={step.kind === 'sending'} onClick={() => setStep({ kind: 'idle' })}>
              {labels.remove}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
