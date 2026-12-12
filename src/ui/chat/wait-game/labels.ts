// Тексты мини-игры в чате (план GAME1, решение 0440). Все строки лежат в messages/*.json в пространстве client.chat.game
// и берутся без форматирования (raw): подстановки {count}, {n}, {items} заполняет браузер. Общий список ключей
// для трёх мест, где собираются тексты: страница обращения в кабинете, чат сайта и виджет (с ним и /m/report).

export const WAIT_GAME_KEYS = [
  'offerTitle',
  'offerText',
  'play',
  'decline',
  'declined',
  'title',
  'hide',
  'tez',
  'level',
  'moves',
  'best',
  'progress',
  'progressOf',
  'rules',
  'pick',
  'good',
  'shelfDone',
  'blocked',
  'undone',
  'solved',
  'undo',
  'reset',
  'next',
  'retry',
  'rack',
  'shelf',
  'shelfEmpty',
  'kind0',
  'kind1',
  'kind2',
  'kind3',
  'kind4',
  'replyTitle',
  'replyText',
  'replyTez',
  'toReply',
  'resume',
  'loading',
] as const;

export type WaitGameLabels = Record<(typeof WAIT_GAME_KEYS)[number], string>;

/** Тексты игры из источника строк или undefined, если хоть одной строки нет: тогда игра не предлагается. */
export function waitGameLabels(get: (key: string) => unknown): WaitGameLabels | undefined {
  const entries = WAIT_GAME_KEYS.map((key) => [key, get(key)] as const);
  if (entries.some(([, value]) => typeof value !== 'string' || value === '')) return undefined;
  return Object.fromEntries(entries) as WaitGameLabels;
}

/** Подстановка {имя} в строку без ICU (как fill в полосе чата). */
export const fillText = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
