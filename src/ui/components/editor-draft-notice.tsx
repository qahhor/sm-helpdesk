'use client';

import { formatTime } from '@/i18n/format';
import { useLocale } from '@/i18n/navigation';
import { Alert } from './alert';
import { Button } from './button';

// Предложение вернуть несохранённую правку редактора (HDW1, У3; решение 0580): строка со временем правки и две
// кнопки. Подписи приходят свойствами со страницы сервера, время в тексте подставляется вместо {time}.

export type EditorDraftLabels = { text: string; restore: string; discard: string };

export function EditorDraftNotice({ savedOn, labels, onRestore, onDiscard }: { savedOn: Date; labels: EditorDraftLabels; onRestore: () => void; onDiscard: () => void }) {
  const time = formatTime(savedOn, useLocale());
  return (
    <Alert tone="info">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-editor-draft>
        <span>{labels.text.replace('{time}', time)}</span>
        <span className="flex gap-2">
          <Button size="small" variant="secondary" onClick={onRestore}>
            {labels.restore}
          </Button>
          <Button size="small" variant="ghost" onClick={onDiscard}>
            {labels.discard}
          </Button>
        </span>
      </div>
    </Alert>
  );
}
