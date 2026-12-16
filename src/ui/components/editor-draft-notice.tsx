'use client';

import { useLocale } from 'next-intl';
import { formatTime } from '@/i18n/format';
import { isLocale } from '@/i18n/locales';
import { Alert } from './alert';
import { Button } from './button';

// Предложение вернуть несохранённую правку редактора (HDW1, У3; решение 0580): строка со временем правки и две
// кнопки. Подписи приходят свойствами со страницы сервера, время в тексте подставляется вместо {time}.

export type EditorDraftLabels = { text: string; restore: string; discard: string };

export function EditorDraftNotice({ savedOn, labels, onRestore, onDiscard }: { savedOn: Date; labels: EditorDraftLabels; onRestore: () => void; onDiscard: () => void }) {
  const locale = useLocale();
  const time = formatTime(savedOn, isLocale(locale) ? locale : 'ru');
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
