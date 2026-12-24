'use client';

import { Paperclip, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/ui/cn';
import { Button } from './button';

// Файлы к обращению и ответу (UX-C-03, FR-TK-13): вставка скриншота из буфера, перетаскивание, выбор файла,
// на телефоне камера и галерея (accept с image/*). Файл уходит прямо в хранилище по подписанной ссылке,
// портал получает только идентификатор загрузки. До отправки видны миниатюра, ход загрузки и кнопка удаления.

export type FilePickerLabels = {
  add: string;
  hint: string;
  remove: string;
  uploading: string;
  ready: string;
  failed: string;
  errors: Record<string, string>;
};

type Item = {
  key: string;
  name: string;
  preview: string | null;
  progress: number;
  state: 'uploading' | 'ready' | 'failed';
  attachmentId?: string;
  error?: string;
};

class UploadError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const PREVIEW_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

type UploadRequest = (url: string, init: { body: unknown }) => Promise<Response>;
const portalRequest: UploadRequest = (url, { body }) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function postJson(url: string, body: unknown, request: UploadRequest): Promise<Record<string, unknown>> {
  const response = await request(url, { body });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new UploadError(typeof data.code === 'string' ? data.code : 'upload');
  return data;
}

/** PUT по подписанной ссылке с ходом загрузки: fetch ход отправки не сообщает. */
function put(url: string, headers: Record<string, string>, file: File, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(Math.round((event.loaded / event.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError('upload')));
    xhr.onerror = () => reject(new UploadError('upload'));
    xhr.send(file);
  });
}

async function upload(file: File, onProgress: (percent: number) => void, extra: Record<string, unknown>, request: UploadRequest): Promise<string> {
  const { attachmentId, url, headers } = (await postJson('/api/uploads/presign', { ...extra, fileName: file.name, size: file.size, mime: file.type }, request)) as {
    attachmentId: string;
    url: string;
    headers: Record<string, string>;
  };
  await put(url, headers, file, onProgress);
  // Цель загрузки (изображение идеи, план M7) нужна и завершению: обработчик выбирает по ней таблицу.
  const { status } = (await postJson('/api/uploads/complete', { ...(typeof extra.purpose === 'string' ? { purpose: extra.purpose } : {}), attachmentId }, request)) as { status: string };
  if (status === 'rejected' || status === 'infected') throw new UploadError('upload');
  return attachmentId;
}

export function FilePicker({
  name = 'attachmentIds',
  takeInitialFiles,
  accept,
  maxFiles,
  labels,
  onBusyChange,
  onFailedChange,
  onFilesEdited,
  locked = false,
  dropOnForm = false,
  presignExtra,
  uploadRequest = portalRequest,
  onReadyChange,
  row,
  rowLabel = false,
  compact,
}: {
  name?: string;
  /** Первые файлы, выбранные до загрузки компонента. Забираем из очереди один раз. */
  takeInitialFiles?: () => File[];
  accept: string;
  maxFiles: number;
  labels: FilePickerLabels;
  onBusyChange?: (busy: boolean) => void;
  onFailedChange?: (failed: boolean) => void;
  onFilesEdited?: () => void;
  /** В чате повтор отправки использует тот же набор файлов. */
  locked?: boolean;
  /** Перетаскивание на поле сообщения, а также на саму кнопку. */
  dropOnForm?: boolean;
  /** Дополнительные поля запроса ссылки: сотрудник передаёт номер обращения, организация файла берётся из него. */
  presignExtra?: Record<string, unknown>;
  /** Запросы ссылки и завершения через сессию виджета. Сам файл уходит в хранилище отдельно, без токена. */
  uploadRequest?: UploadRequest;
  /** Загруженные файлы для формы без отправки через form action (виджет собирает тело запроса сам). */
  onReadyChange?: (attachmentIds: string[]) => void;
  /**
   * Компактный вид для чата (находка треда UI/UX 13.12, решение 0389 п.17): кнопка файла значком в строке с полем
   * ответа, без рамки зоны перетаскивания; подсказка о размерах только после выбора файла. row строит строку поля
   * и получает кнопку файла, список файлов идёт под строкой.
   */
  /** В широкой форме подсказка о файлах помещается справа от кнопки. */
  compact?: boolean;
  /** В строке ответа кабинета рядом со скрепкой остаётся название кнопки. */
  rowLabel?: boolean;
  row?: (attach: ReactNode) => ReactNode;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const countRef = useRef(0);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  const errorText = useCallback((code: string) => labels.errors[code] ?? labels.errors.upload ?? code, [labels.errors]);

  const patch = (key: string, change: Partial<Item>) => setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  const addFiles = useCallback(
    (files: File[]) => {
      if (locked || !files.length) return;
      onFilesEdited?.();
      setNotice(null);
      const room = maxFiles - countRef.current;
      if (files.length > room) setNotice(errorText('too_many_files'));
      for (const file of files.slice(0, Math.max(0, room))) {
        const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        countRef.current += 1;
        const preview = PREVIEW_TYPES.has(file.type) ? URL.createObjectURL(file) : null;
        if (preview) previews.current.add(preview);
        setItems((list) => [...list, { key, name: file.name || 'screenshot.png', preview, progress: 0, state: 'uploading' }]);
        upload(file, (progress) => patch(key, { progress }), presignExtra ?? {}, uploadRequest)
          .then((attachmentId) => patch(key, { state: 'ready', progress: 100, attachmentId }))
          .catch((error: unknown) => patch(key, { state: 'failed', error: errorText(error instanceof UploadError ? error.code : 'upload') }));
      }
    },
    [errorText, locked, maxFiles, onFilesEdited, presignExtra, uploadRequest],
  );

  const take = useRef(takeInitialFiles);
  useEffect(() => {
    if (!take.current) return;
    const files = take.current();
    take.current = undefined;
    addFiles(files);
  }, [addFiles]);

  // Скриншот из буфера обмена: Ctrl+V в любом месте страницы с этой формой.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      addFiles(files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [addFiles]);

  useEffect(() => {
    const form = inputRef.current?.form;
    if (!dropOnForm || !form) return;
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) {
        event.preventDefault();
        setDragging(true);
      }
    };
    const leave = () => setDragging(false);
    const drop = (event: DragEvent) => {
      leave();
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      addFiles([...event.dataTransfer.files]);
    };
    form.addEventListener('dragover', over);
    form.addEventListener('dragleave', leave);
    form.addEventListener('drop', drop);
    return () => {
      form.removeEventListener('dragover', over);
      form.removeEventListener('dragleave', leave);
      form.removeEventListener('drop', drop);
    };
  }, [addFiles, dropOnForm]);

  const failed = items.some((item) => item.state === 'failed');
  useEffect(() => onFailedChange?.(failed), [failed, onFailedChange]);
  const busy = items.some((item) => item.state === 'uploading');
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);
  const readyIds = items.flatMap((item) => (item.state === 'ready' && item.attachmentId ? [item.attachmentId] : [])).join(',');
  useEffect(() => onReadyChange?.(readyIds ? readyIds.split(',') : []), [readyIds, onReadyChange]);

  const remove = (item: Item) => {
    if (item.preview) {
      URL.revokeObjectURL(item.preview);
      previews.current.delete(item.preview);
    }
    setNotice(null);
    onFilesEdited?.();
    countRef.current -= 1;
    setItems((list) => list.filter((other) => other.key !== item.key));
  };

  return (
    <div
      className={cn(
        'flex flex-col gap-2',
        !row && 'rounded-control border border-dashed border-input p-3',
        compact && 'bg-card-soft tablet:flex-row tablet:flex-wrap tablet:items-center',
        dragging && (row ? 'bg-card-soft' : 'border-ring bg-card-soft'),
      )}
      onDragOver={dropOnForm ? undefined : (event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={dropOnForm ? undefined : (event) => {
        event.preventDefault();
        setDragging(false);
        addFiles([...event.dataTransfer.files]);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        disabled={locked}
        multiple
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          addFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      {row ? (
        row(
          <Button disabled={locked} variant="ghost" size={rowLabel ? 'small' : 'icon'} className={rowLabel ? 'min-h-control min-w-0 shrink whitespace-normal px-2 text-link' : 'shrink-0'} aria-label={labels.add} title={labels.hint} onClick={() => inputRef.current?.click()}>
            <Paperclip className="size-5 shrink-0" aria-hidden />
            {rowLabel && labels.add}
          </Button>,
        )
      ) : (
        <Button variant="secondary" className="self-start" onClick={() => inputRef.current?.click()}>
          <Paperclip className="size-4" aria-hidden />
          {labels.add}
        </Button>
      )}
      {(!row || rowLabel || items.length > 0) && <p className={cn('text-sm text-muted-foreground', rowLabel && 'text-caption', compact && 'tablet:flex-1')}>{labels.hint}</p>}
      {notice && (
        <p role="alert" className={cn('text-sm text-destructive-on-bg', compact && 'w-full')}>
          {notice}
        </p>
      )}
      {items.length > 0 && (
        <ul className={cn('flex flex-col gap-2', compact && 'w-full')}>
          {items.map((item) => (
            <li key={item.key} className="flex items-center gap-3 rounded-control bg-card-soft p-2" data-upload={item.state}>
              {item.preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- локальная миниатюра из blob:, оптимизатору недоступна
                <img src={item.preview} alt="" className="size-control shrink-0 rounded-control object-cover" />
              ) : (
                <Paperclip className="size-5 shrink-0 text-secondary-foreground" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item.name}</p>
                <p className={cn('text-sm', item.state === 'failed' ? 'text-destructive-on-bg' : 'text-muted-foreground')} aria-live="polite">
                  {item.state === 'uploading'
                    ? labels.uploading.replace('{percent}', String(item.progress))
                    : item.state === 'ready'
                      ? labels.ready
                      : `${labels.failed}: ${item.error ?? ''}`}
                </p>
                {item.state === 'uploading' && (
                  <progress className="h-1 w-full accent-primary" max={100} value={item.progress} aria-hidden />
                )}
              </div>
              <Button variant="ghost" size="small" disabled={locked} className="min-h-control min-w-control" aria-label={labels.remove.replace('{name}', item.name)} onClick={() => remove(item)}>
                <X className="size-4" aria-hidden />
              </Button>
              {item.state === 'ready' && item.attachmentId && <input type="hidden" name={name} value={item.attachmentId} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
