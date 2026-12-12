// Модуль hdt: черновик ответа агента из опубликованного решения (веха CMP1-1, часть А; решение 0350, п. 1). Чистая
// функция без базы и без модели: текст собирается только из шаблонов messages/*.json на языке обращения и строк копии
// hdk_published. Других слов в черновике нет, поэтому шаги клиент получает в том виде, в каком их утвердил сотрудник
// (CLAUDE.md: шаги клиенту только из опубликованного решения). Порядок как у ответа Теза в письме (hdn/mail/render.ts):
// вступление, заголовок, строки по номерам, ссылка, вопрос. Отправляет черновик только агент после проверки.

/** Строк решения в черновике не больше: как у ответа Теза в письме и Telegram (hdt/core/notify.ts). */
export const REPLY_DRAFT_MAX_LINES = 30;

export type ReplyDraftTexts = {
  /** Вступление: "Похоже, это решение подойдёт". */
  intro: string;
  /** Подпись ссылки на решение целиком. */
  open: string;
  /** Вопрос в конце: помогло ли. */
  closing: string;
  /** Пометка: решения на языке обращения нет, оно на запасном языке. */
  otherLanguage: string;
};

export function replyDraftText(input: { texts: ReplyDraftTexts; title: string; lines: readonly string[]; url: string | null; otherLanguage: boolean }): string {
  const lines = input.lines
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, REPLY_DRAFT_MAX_LINES);
  if (lines.length === 0) throw new Error('В решении нет строк для черновика');
  const parts = [
    input.texts.intro,
    input.otherLanguage ? input.texts.otherLanguage : null,
    input.title.trim() || null,
    lines.map((line, i) => `${i + 1}. ${line}`).join('\n'),
    input.url ? `${input.texts.open}: ${input.url}` : null,
    input.texts.closing,
  ];
  return parts.filter((part): part is string => part !== null && part !== '').join('\n\n');
}
