// Состав страницы обращения сотрудника (план U1, решение 5; решение 0300): основная кнопка шапки по ситуации,
// меню "Статус" и три раздела правой колонки. Без обращения к модулям: права и переходы приходят готовыми со
// страницы (allowedStaffTransitions, роли модуля обращений), здесь только выбор того, что показать.

export type PrimaryTicketAction = 'take' | 'resolve' | null;

/**
 * "Взять себе" видно, если обращение не у этого сотрудника и линия позволяет: обращение второй линии берёт вторая
 * линия, care и admin (решение 0031, пункт 15). Роль product только читает.
 */
export function canTakeTicket(input: { canWrite: boolean; me: string; assigneeId: string | null; line: string; role: string; developmentRoles: readonly string[] }): boolean {
  return input.canWrite && input.assigneeId !== input.me && (input.line === 'l1' || input.developmentRoles.includes(input.role));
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

/** Блоки правой колонки до U1-3 (решение 0291), без карточки "Действия": она ушла в шапку и поля "Работы". */
export const SIDE_BLOCKS = ['client', 'sla', 'work', 'ai', 'relatedSolutions', 'similar', 'knownProblem', 'codeKnowledge', 'tags', 'devTask', 'solution', 'knowledgeMark'] as const;
export type SideBlockId = (typeof SIDE_BLOCKS)[number];

/**
 * Три раздела правой колонки со сворачиванием (аудит 08.12.2026, Н-01). Свёрнутое запоминается на устройстве.
 * "Сведения" открыты по умолчанию; "Подсказки" и "Связи" тоже открыты при первом визите, чтобы подсказка Теза и
 * отметка знаний не прятались от сотрудника, который ещё не выбрал, что ему нужно (решение 0300).
 */
export const SIDE_SECTIONS = [
  { id: 'details', defaultOpen: true, blocks: ['client', 'sla', 'work'] },
  { id: 'hints', defaultOpen: true, blocks: ['ai', 'relatedSolutions', 'similar', 'knownProblem', 'codeKnowledge'] },
  { id: 'links', defaultOpen: true, blocks: ['tags', 'devTask', 'solution', 'knowledgeMark'] },
] as const satisfies readonly { id: string; defaultOpen: boolean; blocks: readonly SideBlockId[] }[];

/** Ключ состояния раздела на устройстве. */
export const sideSectionKey = (id: string) => `hub:ticket-side:${id}`;
