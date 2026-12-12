// Состав страницы обращения сотрудника (план U1, решение 5; решение 0300): основная кнопка шапки по ситуации,
// меню "Статус" и четыре раздела правой колонки. Без обращения к модулям: права и переходы приходят готовыми со
// страницы (allowedStaffTransitions, роли модуля обращений), здесь только выбор того, что показать.

export type PrimaryTicketAction = 'take' | 'resolve' | null;

/** Кто ведёт линию продаж: как SALES_LINE_ROLES модуля обращений (EXT1-5). */
const SALES_LINE: readonly string[] = ['sales', 'care', 'admin'];

/**
 * "Взять себе" видно, если обращение не у этого сотрудника и линия позволяет: обращение второй линии берёт вторая
 * линия, care и admin (решение 0031, пункт 15). Роль product только читает.
 */
export function canTakeTicket(input: { canWrite: boolean; me: string; assigneeId: string | null; line: string; role: string; developmentRoles: readonly string[] }): boolean {
  // Линию продаж берёт тот, кто её ведёт (EXT1-5): страница даёт canWrite только ему.
  return input.canWrite && input.assigneeId !== input.me && (input.line === 'l1' || input.line === 'sales' || input.developmentRoles.includes(input.role));
}

/**
 * Поле "Исполнитель" (разбор модуля hdt, план MR1, пункт А): обращение второй линии назначает вторая линия, care и
 * admin, и исполнитель только из них, как проверяет модуль обращений (решение 0031, пункты 15 и 26). Остальным поле
 * показывается строкой "Исполнитель" в сведениях.
 */
export function assigneeChoice<S extends { role: string }>(input: {
  canWrite: boolean;
  line: string;
  role: string;
  assignable: readonly S[];
  developmentRoles: readonly string[];
}): { editable: boolean; options: S[] } {
  if (!input.canWrite) return { editable: false, options: [] };
  // Линия продаж (EXT1-5, решение 0348): исполнитель из продаж, care и admin; на первую линию продажи не назначаются.
  if (input.line === 'sales') return { editable: true, options: input.assignable.filter((s) => SALES_LINE.includes(s.role)) };
  if (input.line === 'l1') return { editable: true, options: input.assignable.filter((s) => s.role !== 'sales') };
  if (!input.developmentRoles.includes(input.role)) return { editable: false, options: [] };
  return { editable: true, options: input.assignable.filter((s) => input.developmentRoles.includes(s.role)) };
}

/** Одна основная кнопка (принцип 2 плана U1): "Взять себе", иначе "Решено", если переход разрешён, иначе кнопки нет. */
export function primaryTicketAction({ canTake, transitions }: { canTake: boolean; transitions: readonly string[] }): PrimaryTicketAction {
  if (canTake) return 'take';
  if (transitions.includes('resolved')) return 'resolve';
  return null;
}

/** Переходы меню "Статус". Когда основная кнопка "Решено", в меню его нет: форма итога на странице одна. */
export function statusMenuTransitions<T extends string>(transitions: readonly T[], primary: PrimaryTicketAction): T[] {
  return primary === 'resolve' ? transitions.filter((to) => to !== 'resolved') : [...transitions];
}

/** Блоки правой колонки: 12 блоков U1-3 (решение 0291), "Контекст" по макету 8.4 (UX8, Р-2) и "Сводка переписки" (CMP1-1). */
export const SIDE_BLOCKS = ['client', 'sla', 'context', 'work', 'summary', 'similar', 'relatedSolutions', 'ai', 'knownProblem', 'tags', 'solution', 'knowledgeMark', 'devTask', 'codeKnowledge'] as const;
export type SideBlockId = (typeof SIDE_BLOCKS)[number];

/**
 * Четыре раздела правой колонки со сворачиванием (аудит 08.12.2026, Н-01) в порядке макета 8.4 (UX8, Р-2): клиент,
 * сроки, контекст, затем похожие, в конце разработка. Свёрнутое запоминается на устройстве. Все разделы открыты при
 * первом визите, чтобы подсказка Теза и отметка знаний не прятались от сотрудника, который ещё не выбрал, что ему
 * нужно (решение 0300, UX8 его не меняет).
 */
export const SIDE_SECTIONS = [
  { id: 'details', defaultOpen: true, blocks: ['client', 'sla', 'context', 'work', 'summary'] },
  { id: 'hints', defaultOpen: true, blocks: ['similar', 'relatedSolutions', 'ai', 'knownProblem'] },
  { id: 'links', defaultOpen: true, blocks: ['tags', 'solution', 'knowledgeMark'] },
  { id: 'development', defaultOpen: true, blocks: ['devTask', 'codeKnowledge'] },
] as const satisfies readonly { id: string; defaultOpen: boolean; blocks: readonly SideBlockId[] }[];

/** Ключ состояния раздела на устройстве. */
export const sideSectionKey = (id: string) => `hub:ticket-side:${id}`;

/** Поля контекста из Smartup (виджет, план M6) в порядке показа в блоке "Контекст". */
export const CONTEXT_FIELDS = ['moduleCode', 'screen', 'version', 'platform', 'errorCode', 'errorText'] as const;
export type ContextLineField = (typeof CONTEXT_FIELDS)[number] | 'errorSignature';

/**
 * Строки блока "Контекст" из уже прочитанного обращения, без запросов (UX8, Р-2): поля контекста Smartup, затем
 * сигнатура ошибки. Только непустые строки; сигнатура, совпавшая с кодом ошибки, не повторяется.
 */
export function ticketContextLines({ context, errorSignature }: { context: unknown; errorSignature: string | null }): [ContextLineField, string][] {
  const source = typeof context === 'object' && context !== null ? (context as Record<string, unknown>) : {};
  const lines: [ContextLineField, string][] = CONTEXT_FIELDS.flatMap((field) => {
    const value = source[field];
    return typeof value === 'string' && value.trim() !== '' ? [[field, value] as [ContextLineField, string]] : [];
  });
  const signature = errorSignature?.trim() ?? '';
  const code = typeof source.errorCode === 'string' ? source.errorCode.trim() : '';
  if (signature !== '' && signature !== code) lines.push(['errorSignature', signature]);
  return lines;
}
