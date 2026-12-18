import type { Locale } from '@/i18n/locales';
import type { MediaItem } from '@/modules/hdk/api/media';
import { Card, CardContent } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { MediaMetaForm, type MediaMetaLabels } from './MediaMetaForm';

// Плитки медиатеки (веха K1, задача 4): снимок, пространство, число статей, аудитория, итог проверок и форма описания.
// Строки и даты готовит страница сервера.

export type MediaGridItem = MediaItem & { src: string; spaceName: string; uploaded: string; imageAlt: string };
export type MediaGridLabels = MediaMetaLabels & {
  list: string;
  articles: (count: number) => string;
  space: (name: string) => string;
  uploaded: (date: string) => string;
  size: (width: number, height: number) => string;
  audience: (audience: MediaItem['audience']) => string;
  scan: (status: MediaItem['scanStatus']) => string;
  ocr: (status: MediaItem['ocrStatus']) => string;
};

export function MediaGrid({ items, labels, locales }: { items: MediaGridItem[]; labels: MediaGridLabels; locales: readonly Locale[] }) {
  return (
    <ul aria-label={labels.list} className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3" data-testid="kb-media">
      {items.map((item) => (
        <li key={item.mediaId} id={`media-${item.mediaId}`} className="scroll-mt-20 target:ring-2 target:ring-ring" data-media={item.mediaId}>
          <Card className="h-full">
            <CardContent className="flex flex-col gap-3 pt-6">
              {item.scanStatus === 'clean' ? (
                // eslint-disable-next-line @next/next/no-img-element -- файл отдаёт обработчик рабочего места, не оптимизатор изображений
                <img src={item.src} alt={item.imageAlt} loading="lazy" className="max-h-40 w-full rounded-control border border-border object-contain" />
              ) : (
                <StatusLabel tone={item.scanStatus === 'pending' ? 'blue' : 'orange'}>{labels.scan(item.scanStatus)}</StatusLabel>
              )}
              <p className="break-words font-semibold">{item.fileName}</p>
              <ul className="flex flex-col gap-1 text-sm text-secondary-foreground">
                <li>{labels.space(item.spaceName)}</li>
                <li>{labels.uploaded(item.uploaded)}</li>
                {item.width !== null && item.height !== null && <li>{labels.size(item.width, item.height)}</li>}
              </ul>
              <span className="flex flex-wrap gap-1">
                <StatusLabel tone="gray">{labels.articles(item.articles)}</StatusLabel>
                <StatusLabel tone={item.audience ? 'green' : 'gray'}>{labels.audience(item.audience)}</StatusLabel>
                {item.ocrStatus === 'found' && <StatusLabel tone="orange">{labels.ocr('found')}</StatusLabel>}
              </span>
              <MediaMetaForm item={item} labels={labels} locales={locales} />
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
