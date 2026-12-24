'use client';

import { SendHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';

export type ChatToolsLabels = {
  files: FilePickerLabels;
  shortcut: string;
  send: string;
  sending: string;
  busy: string;
  removeFailed: string;
  keepOpen: string;
};

/** Одинаковые вложения и отправка у первого сообщения и у продолжения диалога. */
export function ChatTools({ labels, accept, maxFiles, busy, empty, queued, uploading, failed, onUploading, onFailed, onFilesEdited }: {
  labels: ChatToolsLabels;
  accept: string;
  maxFiles: number;
  busy: boolean;
  empty: boolean;
  queued: boolean;
  uploading: boolean;
  failed: boolean;
  onUploading: (value: boolean) => void;
  onFailed: (value: boolean) => void;
  onFilesEdited?: () => void;
}) {
  const [ready, setReady] = useState<string[]>([]);
  return (
    <>
      <FilePicker
        accept={accept}
        maxFiles={maxFiles}
        onBusyChange={onUploading}
        onFailedChange={onFailed}
        onFilesEdited={onFilesEdited}
        onReadyChange={setReady}
        locked={busy || queued}
        dropOnForm
        labels={labels.files}
        rowLabel
        row={(attach) => (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            {attach}
            <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-3">
              <span className="hidden text-caption text-muted-foreground laptop:block">{labels.shortcut}</span>
              {!queued && (
                <Button type="submit" disabled={busy || empty || uploading || failed} aria-busy={busy || undefined}>
                  <SendHorizontal aria-hidden className="size-4 shrink-0" />
                  {busy ? labels.sending : labels.send}
                </Button>
              )}
            </div>
          </div>
        )}
      />
      <p role="status" className="text-sm text-secondary-foreground empty:sr-only">
        {failed ? labels.removeFailed : uploading ? labels.busy : queued && ready.length ? labels.keepOpen : busy && !queued ? labels.sending : ''}
      </p>
    </>
  );
}
