// Модуль hdp, слой pref: константы известных проблем, рассылок и объявлений (docs/naming.md, раздел 5; план M5c).

import { PERMISSIONS } from '@/modules/hdc/pref';

/** Статусы известной проблемы (FR-KP-02): изучаем, причина найдена, исправляем, исправлено, закрыто. */
/** draft: черновик AI-сотрудника или всплеска сигнатуры (веха M8b, решение 20): не активный, клиенту не виден. */
export const PROBLEM_STATUSES = ['draft', 'investigating', 'cause_found', 'fixing', 'fixed', 'closed'] as const;
export type ProblemStatus = (typeof PROBLEM_STATUSES)[number];
/** Итог черновика проблемы (волна 9, миграция 0135): принят или отклонён. */
export const PROBLEM_DRAFT_OUTCOMES = ['accepted', 'rejected'] as const;
export type ProblemDraftOutcome = (typeof PROBLEM_DRAFT_OUTCOMES)[number];

/**
 * Активные статусы (решение 7): проблема притягивает новые обращения по сигнатуре и показывается баннером. Исправленная
 * и закрытая не активны: та же ошибка после исправления может быть новым сбоем. Тот же перечень держит база
 * (app.hdp_problem_signatures_active, миграция 0098).
 */
export const ACTIVE_PROBLEM_STATUSES = ['investigating', 'cause_found', 'fixing'] as const satisfies readonly ProblemStatus[];
export const isActiveProblem = (status: ProblemStatus): boolean => (ACTIVE_PROBLEM_STATUSES as readonly string[]).includes(status);

/** Статусы, которые сотрудник ставит на карточке. Закрытие идёт только окном закрытия с итоговым текстом (решение 20). */
export const SETTABLE_PROBLEM_STATUSES = ['investigating', 'cause_found', 'fixing', 'fixed'] as const satisfies readonly ProblemStatus[];

/** Роли, которые создают, ведут, рассылают и закрывают проблемы (FR-KP-03, решение 3). Тот же перечень: app.hdp_can_write. */
export const PROBLEM_WRITER_ROLES = PERMISSIONS['problems.write'].roles;

/** Вид проблемы (план SQ1, решение 0423): ошибка продукта или сбой сервиса. */
export const PROBLEM_KINDS = ['bug', 'outage'] as const;

/**
 * Виды находок проверки публичного текста, у которых есть подпись на экране (план HDP1, часть А, К2): одним списком
 * для карточки проблемы, окна рассылки и объявлений. Неизвестный вид страница не показывает подписью.
 */
export const PUBLIC_FINDING_KINDS = ['phone', 'email', 'inn', 'pinfl', 'digits', 'server', 'internal', 'link', 'org', 'ai_phrase'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];
/** Важность сбоя: sev1 Smartup недоступен, sev2 не работает важная часть, sev3 частичный сбой. */
export const OUTAGE_SEVERITIES = ['sev1', 'sev2', 'sev3'] as const;
export type OutageSeverity = (typeof OUTAGE_SEVERITIES)[number];
export const OUTAGE_POSTMORTEM_MAX = 10_000;
export const OUTAGE_SERVERS_MAX = 50;

/** Пределы длины текстов (миграция 0098). */
export const PROBLEM_TITLE_MAX = 200;
export const PROBLEM_BODY_MAX = 5000;
export const PROBLEM_NUMBER_MAX = 1_000_000_000;

/** Исправленная проблема видна клиентам на странице проблем столько суток (FR-KP-09). */
export const FIXED_SHOWN_DAYS = 30;

/**
 * Рассылка (решения 17, 18, 20): обновление или итог закрытия; черновик окна подтверждения, подтверждена, идёт,
 * разослана, доставлена частично (предел попыток пройден, решение 0173, миграция 0142).
 */
export const BROADCAST_KINDS = ['update', 'closing'] as const;
export type BroadcastKind = (typeof BROADCAST_KINDS)[number];
export const BROADCAST_STATUSES = ['draft', 'queued', 'sending', 'done', 'partial'] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];
/** Получатели рассылки: привязанные обращения в этих статусах (решение 17). */
export const BROADCAST_TICKET_STATUSES = ['new', 'in_progress', 'waiting_customer', 'in_development'] as const;
export const BROADCAST_BODY_MAX = 5000;

/** Объявления (FR-ANN-01, решение 24): виды, аудитории, предел периода показа. */
export const ANNOUNCEMENT_KINDS = ['maintenance', 'outage', 'news'] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];
export const ANNOUNCEMENT_AUDIENCES = ['all', 'server', 'module'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];
/** Кто пишет объявления (FR-ANN-01). Тот же перечень: app.hdp_can_announce. */
export const ANNOUNCEMENT_WRITER_ROLES = PERMISSIONS['announcements.write'].roles;
export const ANNOUNCEMENT_MAX_DAYS = 90;
export const ANNOUNCEMENT_ARCHIVE_DAYS = 90;
export const ANNOUNCEMENT_TITLE_MAX = 200;
export const ANNOUNCEMENT_BODY_MAX = 3000;
/** Где показывается баннер: главная и страницы портала, форма нового обращения, панель виджета. */
export const ANNOUNCEMENT_SURFACES = ['portal', 'form', 'widget'] as const;
export type AnnouncementSurface = (typeof ANNOUNCEMENT_SURFACES)[number];
