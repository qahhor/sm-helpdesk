// Запасной опрос страницы обращения (аудит 06.12.2026, П1; решение 0280). Когда поток событий недоступен, вкладка раз
// в 5 секунд не перечитывает всю страницу, а спрашивает у сервера одним коротким запросом, появилось ли после показа
// новое сообщение или событие обращения. Страница перечитывается только при изменении.

export type ChangedCheck = { changed: boolean; at: string };

/** Адрес проверки: адрес потока обращения с признаком check и временем, с которого искать изменения. */
export const liveCheckUrl = (streamUrl: string, since: string): string => `${streamUrl}&check=1&since=${encodeURIComponent(since)}`;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Спрашивает сервер, изменилось ли обращение после since. null: ответа нет или он не разобран, изменений вкладка не
 * знает и страницу не перечитывает (следующая попытка через 5 секунд).
 */
export async function checkChangedSince(streamUrl: string, since: string, fetchImpl: FetchLike = fetch): Promise<ChangedCheck | null> {
  try {
    const response = await fetchImpl(liveCheckUrl(streamUrl, since), { cache: 'no-store', headers: { accept: 'application/json' } });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null) return null;
    const { changed, at } = body as Record<string, unknown>;
    if (typeof changed !== 'boolean' || typeof at !== 'string') return null;
    return { changed, at };
  } catch {
    return null;
  }
}
