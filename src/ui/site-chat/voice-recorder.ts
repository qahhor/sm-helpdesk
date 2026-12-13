// Запись голоса в чате сайта (план VC1, шаг VC1-4, решение 0444). Модуль грузится только по нажатию кнопки записи
// (import() в VoiceButton): в первый экран чата он не входит. Chrome и Firefox пишут Opus в WebM или Ogg, Safari AAC в
// MP4. Запись моно с подавлением шума, 32 кбит/с: 2 минуты укладываются в 0,5 МБ (Safari может писать плотнее, тогда
// запись останавливается раньше по пределу размера).

export type Recording = { blob: Blob; mime: string };
export type Recorder = { stop: () => void; cancel: () => void };

const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];

/** Запись по одному куску в секунду: таймер и предел размера проверяются на каждом куске. */
export async function startRecording(opts: { maxMs: number; maxBytes: number; onTick: (ms: number) => void; onDone: (recording: Recording | null) => void }): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  let size = 0;
  let cancelled = false;
  const started = Date.now();
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  const stop = () => {
    if (recorder.state !== 'inactive') recorder.stop();
  };
  recorder.ondataavailable = (event) => {
    if (event.data.size === 0) return;
    chunks.push(event.data);
    size += event.data.size;
    const ms = Date.now() - started;
    opts.onTick(ms);
    if (ms >= opts.maxMs || size >= opts.maxBytes) stop();
  };
  recorder.onstop = () => {
    release();
    const mime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0] ?? 'audio/webm';
    opts.onDone(cancelled || size === 0 ? null : { blob: new Blob(chunks, { type: mime }), mime });
  };
  recorder.start(1000);
  return {
    stop,
    cancel: () => {
      cancelled = true;
      stop();
      release();
    },
  };
}
