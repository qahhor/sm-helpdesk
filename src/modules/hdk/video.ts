import { isAllowedHref, VIDEO_ID, VIDEO_PROVIDERS, type VideoProvider } from './doc-rules';

// Видео по ссылке (веха K1, задача 1; KB-37; план K1, решение 2). Ссылка автора разбирается здесь в пару
// { provider, videoId }: адреса в документе нет, страницу видео строит отрисовка из кода поставщика. Запросов в сеть
// нет ни при разборе, ни при отрисовке. Какие сайты разрешены, задаёт VIDEO_PROVIDERS (doc-rules.ts): YouTube и Vimeo
// (решение владельца 0220, пункт 3). Кадр поставщика страница статьи загружает только по нажатию читателя
// (src/ui/doc/VideoPlayer.tsx, решение 0209). Файл без зависимостей: его берёт и редактор в браузере.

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

/**
 * Узлы кадра видео: YouTube без cookie и плеер Vimeo. Их же и только их политика CSP страницы статьи пускает во
 * frame-src (src/security/csp.ts, VIDEO_FRAME_SRC; тест сверяет списки).
 */
export const VIDEO_FRAME_ORIGINS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'] as const;

/**
 * Адрес кадра поставщика для показа после нажатия читателя. Строится из кода поставщика и проверенного идентификатора;
 * autoplay: читатель уже нажал "Смотреть", второе нажатие не нужно. Vimeo с dnt=1: плеер не отслеживает зрителя.
 */
export function videoEmbedUrl(provider: VideoProvider, videoId: string): string {
  const id = encodeURIComponent(videoId);
  return provider === 'youtube' ? `${VIDEO_FRAME_ORIGINS[0]}/embed/${id}?autoplay=1` : `${VIDEO_FRAME_ORIGINS[1]}/video/${id}?autoplay=1&dnt=1`;
}
