import type { VersionState } from './pref';

// Модуль hdk: таблица переходов состояния версии (ТЗ 18.7, строки 4321-4334; веха K2, задача 1, решения 1-3, 9, 10
// плана K2). Чистые данные без базы: экраны по ним решают, какие действия показать, слой api проверяет запрос до
// базы. Окончательно переход разрешает триггер app.hdk_article_versions_guard() (миграции 0160, 0161) с той же
// таблицей; расходиться они не должны (tests/unit/hdk-flow.test.ts и tests/integration/kb-version-states.test.ts).

/** Наименьший уровень сотрудника в пространстве статьи (ТЗ 18.5) или system: переход делает только система. */
export type FlowLevel = 2 | 3 | 4 | 5 | 'system';

export type FlowTransition = {
  from: VersionState;
  to: VersionState;
  level: FlowLevel;
  /** Только при прямой публикации: срочная правка, перевод или правило в один шаг с self_publish (directPublish). */
  direct?: true;
};

export const FLOW_TRANSITIONS: readonly FlowTransition[] = [
  // Автор отправляет рецензенту; рецензент возвращает (есть открытое замечание) или утверждает (открытых нет).
  { from: 'draft', to: 'in_review', level: 2 },
  { from: 'in_review', to: 'draft', level: 3 },
  { from: 'in_review', to: 'approved', level: 3 },
  // Публикующий публикует утверждённое сразу или назначает дату; в срок публикует система; дату можно отменить.
  { from: 'approved', to: 'published', level: 4 },
  { from: 'approved', to: 'scheduled', level: 4 },
  { from: 'scheduled', to: 'published', level: 'system' },
  { from: 'scheduled', to: 'approved', level: 4 },
  // Автор решил доработать утверждённое: утверждение сбрасывается.
  { from: 'approved', to: 'draft', level: 2 },
  // Прежняя опубликованная версия языка при публикации следующей (её меняет транзакция публикующего или системы).
  { from: 'published', to: 'superseded', level: 4 },
  // Черновик сразу в опубликованные: срочная правка, перевод, правило в один шаг с самопубликацией (этап 1, FR-SOL-05).
  { from: 'draft', to: 'published', level: 4, direct: true },
  // Отклонить: автор свой черновик, управляющий версию в любом рабочем состоянии. Версия остаётся в истории.
  { from: 'draft', to: 'rejected', level: 2 },
  { from: 'in_review', to: 'rejected', level: 5 },
  { from: 'approved', to: 'rejected', level: 5 },
  { from: 'scheduled', to: 'rejected', level: 5 },
];

export function transitionOf(from: VersionState, to: VersionState): FlowTransition | null {
  return FLOW_TRANSITIONS.find((t) => t.from === from && t.to === to) ?? null;
}

export type FlowActor = { type: 'staff'; level: number } | { type: 'system' };

/**
 * Разрешён ли переход актору. Система делает любой переход таблицы (фоновые задачи, машинный перевод); сотрудник
 * только со своим уровнем, кроме переходов системы. Условия рецензии (назначенный рецензент, замечания, четыре
 * глаза) проверяет база и core/approval.ts, здесь их нет.
 */
export function canTransition(from: VersionState, to: VersionState, actor: FlowActor, ctx: { direct: boolean } = { direct: false }): boolean {
  const t = transitionOf(from, to);
  if (!t) return false;
  if (actor.type === 'system') return true;
  if (t.level === 'system' || actor.level < t.level) return false;
  return !t.direct || ctx.direct;
}

/** Правило согласования пространства (KB-43): шаги и можно ли автору публиковать без второго человека. */
export type PolicyCore = { steps: number; self_publish: boolean };

/**
 * Можно ли публиковать черновик без проверки (решения 6, 9, 10 плана K2): перевод; срочная правка поверх уже
 * опубликованной версии языка; правило в один шаг с самопубликацией ("Для клиентов" и "Внутреннее", как на этапе 1).
 * То же считает функция базы app.kb_direct_publish (миграция 0160).
 */
export function directPublish(input: { isTranslation: boolean; isUrgent: boolean; hasPublished: boolean; policy: PolicyCore }): boolean {
  if (input.isTranslation) return true;
  if (input.isUrgent && input.hasPublished) return true;
  return input.policy.steps === 1 && input.policy.self_publish;
}
