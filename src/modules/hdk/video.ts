import { isAllowedHref, VIDEO_ID, VIDEO_PROVIDERS, type VideoProvider } from './doc-rules';

// Видео по ссылке (веха K1, задача 1; KB-37; план K1, решение 2). Ссылка автора разбирается здесь в пару
// { provider, videoId }: адреса в документе нет, страницу видео строит отрисовка из кода поставщика. Запросов в сеть
// нет ни при разборе, ни при отрисовке. Какие сайты разрешены, задаёт VIDEO_PROVIDERS (doc-rules.ts): перечень пуст до
// решения владельца, разбор ссылок готов для YouTube и Vimeo. Файл без зависимостей: его берёт и редактор в браузере.

type Parser = { hosts: readonly string[]; id: (url: URL) => string | null };

const PARSERS: Record<VideoProvider, Parser> = {
  youtube: {
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'youtube-nocookie.com'],
    id: (url) => {
      if (url.hostname === 'youtu.be') return url.pathname.slice(1);
      if (url.pathname === '/watch') return url.searchParams.get('v');
      const match = /^\/(?:embed|shorts|live)\/([^/]+)$/.exec(url.pathname);
      return match?.[1] ?? null;
    },
  },
  vimeo: {
    hosts: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
    id: (url) => /^\/(?:video\/)?(\d{6,12})$/.exec(url.pathname)?.[1] ?? null,
  },
};

/** Поставщик и идентификатор видео по ссылке; сайт вне списка или не ссылка на видео: null. */
export function parseVideoUrl(href: string, providers: readonly VideoProvider[] = VIDEO_PROVIDERS): { provider: VideoProvider; videoId: string } | null {
  if (!isAllowedHref(href) || href.startsWith('/')) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  for (const provider of providers) {
    const parser = PARSERS[provider];
    if (!parser.hosts.includes(url.hostname) || url.port !== '') continue;
    const videoId = parser.id(url);
    return videoId && VIDEO_ID.test(videoId) ? { provider, videoId } : null;
  }
  return null;
}

/** Страница видео у поставщика. Строится из кода поставщика и проверенного идентификатора. */
export function videoPageUrl(provider: VideoProvider, videoId: string): string {
  const id = encodeURIComponent(videoId);
  return provider === 'youtube' ? `https://www.youtube.com/watch?v=${id}` : `https://vimeo.com/${id}`;
}
