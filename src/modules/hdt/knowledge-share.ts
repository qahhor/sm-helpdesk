// Модуль hdt, чистые функции второго числа решения ТЗ 83 (план W9, задача 4, решение 0184): "доля обращений вида
// вопрос, на которые ответ уже есть в знаниях поддержки". Запросов здесь нет: их делают core/metrics.ts и модули
// hda и hdk, а эти функции разбирают ссылки и складывают признаки.

/** Номер решения в адресе: как у адреса решения модуля hdk (без ведущего нуля, до 12 цифр). */
const NUMBER = '([1-9]\\d{0,11})';
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Номера решений из ссылок вида {HUB_URL}/{ru|uz|en}/help/a/{номер}-{slug} в тексте (язык в адресе можно опустить,
 * slug тоже). Ссылки на другие адреса и номера неверного вида не берутся. Порядок первого появления, без повторов.
 */
export function helpLinkNumbers(body: string, hubUrl: string): number[] {
  let origin: string;
  try {
    origin = new URL(hubUrl).origin;
  } catch {
    return [];
  }
  const pattern = new RegExp(`(?<![\\w.:/@-])${escape(origin)}/(?:(?:ru|uz|en)/)?help/a/${NUMBER}(?![\\w])`, 'gi');
  const found: number[] = [];
  for (const match of body.matchAll(pattern)) {
    const number = Number(match[1]);
    if (Number.isSafeInteger(number) && !found.includes(number)) found.push(number);
  }
  return found;
}

/** Признаки обращения: решения, которыми ответил помощник (а), номера из ссылок сотрудника (б), решения
 * объединённых кандидатов (в) и решение отметки сотрудника "ответ уже был в знаниях" (г). */
export type KnowledgeSigns = { ai: readonly string[]; link: readonly number[]; merged: readonly string[]; marked: readonly string[] };
export type KnowledgeTicket = { ticketId: string; createdOn: Date; signs: KnowledgeSigns };

/** Решение для клиентов с публикацией: первая публикация и обращения, из которых оно выросло (источники не позже
 * первой публикации; обращение, добавленное объединением кандидата после неё, сюда не входит). */
export type SolutionFact = { articleId: string; number: number; firstPublishedOn: Date; sourceTicketIds: readonly string[] };

export type KnowledgeShareCounts = { base: number; answered: number; ai: number; link: number; merged: number; marked: number };

/**
 * Обращения с готовым ответом в знаниях: хотя бы один признак с решением для клиентов, опубликованным строго раньше
 * создания обращения и выросшим не из этого обращения. Обращение с несколькими признаками входит в answered один раз;
 * разбивка по признакам считает каждый признак отдельно.
 */
export function countKnowledgeShare(tickets: readonly KnowledgeTicket[], facts: readonly SolutionFact[]): KnowledgeShareCounts {
  const byId = new Map(facts.map((f) => [f.articleId, f]));
  const byNumber = new Map(facts.map((f) => [f.number, f]));
  const counts: KnowledgeShareCounts = { base: tickets.length, answered: 0, ai: 0, link: 0, merged: 0, marked: 0 };
  for (const t of tickets) {
    const ready = (f: SolutionFact | undefined) => f !== undefined && f.firstPublishedOn.getTime() < t.createdOn.getTime() && !f.sourceTicketIds.includes(t.ticketId);
    const signs = {
      ai: t.signs.ai.some((id) => ready(byId.get(id))),
      link: t.signs.link.some((n) => ready(byNumber.get(n))),
      merged: t.signs.merged.some((id) => ready(byId.get(id))),
      marked: t.signs.marked.some((id) => ready(byId.get(id))),
    };
    if (signs.ai) counts.ai += 1;
    if (signs.link) counts.link += 1;
    if (signs.merged) counts.merged += 1;
    if (signs.marked) counts.marked += 1;
    if (signs.ai || signs.link || signs.merged || signs.marked) counts.answered += 1;
  }
  return counts;
}
