'use client';

import { useState } from 'react';
import { type VideoProvider, videoEmbedUrl, videoPageUrl } from '@/modules/hdk/api/doc-rules';
import { Button } from '@/ui/components/button';

// Видео в статье с кадром по нажатию читателя (решение владельца 0220, пункт 3; решение 0209). До нажатия на странице
// только заставка: название, кнопка "Смотреть видео" и ссылка на страницу поставщика. Ни кадра, ни картинки, ни скрипта
// поставщика: браузер читателя к сайту видео не обращается. После нажатия рамка с адресом из кода поставщика
// (youtube-nocookie.com или player.vimeo.com); политика CSP страницы статьи пускает в рамку только эти два узла.
// sandbox: скрипты и своё происхождение плеера (без них плеер не работает) и полноэкранный показ; ни всплывающих окон,
// ни перехода страницы, ни форм. allow: только автозапуск после нажатия, полный экран и картинка в картинке.

export function VideoPlayer({
  id,
  provider,
  videoId,
  title,
  labels,
}: {
  id: string;
  provider: VideoProvider;
  videoId: string;
  title: string;
  labels: { play: string; open: string };
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <div data-block={id} data-video={provider} className="flex flex-col gap-2 rounded-control border border-border bg-card-soft p-3">
      {title && <span className="font-semibold">{title}</span>}
      {playing ? (
        <iframe
          src={videoEmbedUrl(provider, videoId)}
          title={title || labels.play}
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="aspect-video w-full rounded-control border-0"
        />
      ) : (
        <Button variant="secondary" size="small" className="self-start" onClick={() => setPlaying(true)}>
          {labels.play}
        </Button>
      )}
      <a href={videoPageUrl(provider, videoId)} rel="noopener noreferrer nofollow" target="_blank" className="self-start text-sm">
        {labels.open}
      </a>
    </div>
  );
}
