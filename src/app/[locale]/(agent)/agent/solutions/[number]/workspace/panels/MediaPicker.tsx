'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import type { MediaItem } from '@/modules/hdk/api/media';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { listMediaAction } from '../../../../kb/media/actions';
import { type PickerState, pickerState } from './media-picker-state';
import { SectionTitle } from '@/ui/components/typography';

// Выбор изображения из медиатеки в окне снимка (веха K1, задача 4; KB-41): одно изображение вставляется во многие
// статьи без повторной загрузки. Показываются проверенные изображения, видимые сотруднику; описание на языке статьи
// подставит публикация, в документ идёт только идентификатор.

/** pickOf: "Вставить: {name}", имя кнопки с именем файла (HDK1 У10); failed: медиатека не загрузилась (У11). */
export type MediaPickerLabels = { title: string; search: string; empty: string; pick: string; pickOf: string; failed: string; loading: string };

export function MediaPicker({ labels, locale, onPick }: { labels: MediaPickerLabels; locale: Locale; onPick: (result: { fileId: string; alt: string }) => void }) {
  const pathname = usePathname();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<PickerState<MediaItem>>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      listMediaAction(query.trim() ? { query: query.trim() } : {}).then(
        (result) => {
          if (alive) setState(pickerState(result.ok ? { ok: true, items: result.items.filter((item) => item.scanStatus === 'clean') } : { ok: false }));
        },
        () => {
          if (alive) setState(pickerState(null));
        },
      );
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  // Адрес файла с языком страницы (первый сегмент пути), описание на языке статьи.
  const base = `/${pathname.split('/')[1] ?? ''}/agent/kb/media`;
  return (
    <section aria-labelledby="media-picker-title" className="flex flex-col gap-3" data-testid="media-picker">
      <SectionTitle as="h3" size="sub" id="media-picker-title">
        {labels.title}
      </SectionTitle>
      <div className="flex flex-col gap-1">
        <Label htmlFor="media-picker-search">{labels.search}</Label>
        <Input id="media-picker-search" type="search" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
      </div>
      {state.kind === 'loading' ? (
        <p role="status">{labels.loading}</p>
      ) : state.kind === 'failed' ? (
        <p role="alert" className="text-danger">
          {labels.failed}
        </p>
      ) : state.items.length === 0 ? (
        <p role="status">{labels.empty}</p>
      ) : (
        <ul className="grid gap-3 tablet:grid-cols-2">
          {state.items.map((item) => (
            <li key={item.mediaId} className="flex flex-col gap-2 rounded-control border border-border p-2" data-media={item.mediaId}>
              {/* eslint-disable-next-line @next/next/no-img-element -- файл отдаёт обработчик рабочего места */}
              <img src={`${base}/${item.mediaId}/file`} alt={item.alt[locale] ?? item.alt.ru ?? ''} loading="lazy" className="max-h-40 w-full object-contain" />
              <span className="break-words text-sm">{item.alt[locale] ?? item.fileName}</span>
              <Button type="button" size="small" variant="secondary" className="self-start" aria-label={labels.pickOf.replace('{name}', item.alt[locale] ?? item.fileName)} onClick={() => onPick({ fileId: item.mediaId, alt: '' })}>
                {labels.pick}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
