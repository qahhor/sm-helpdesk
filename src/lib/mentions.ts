// Номер знака @ сохраняется при удалении пробелов по краям и при смене переводов строк в форме.
// Имя остаётся в обычном тексте заметки. Перед отправкой сервер сверяет его со справочником.
export type MentionPick = { index: number; length: number; userId: string };

export const mentionName = (name: string) => name.trim().replace(/\s+/g, ' ');
export const mentionWord = /[\p{L}\p{M}\p{N}_]/u;

// Упоминание линии во внутренней заметке (CR-10, решение 0530). Администратора отдельно не зовут.
export const TEAM_MENTIONS: Readonly<Record<string, string>> = {
  l1: 'agent_l1',
  'первая линия': 'agent_l1',
  l2: 'agent_l2',
  'вторая линия': 'agent_l2',
  care: 'care',
  забота: 'care',
  product: 'product',
  продукт: 'product',
  sales: 'sales',
  продажи: 'sales',
};
