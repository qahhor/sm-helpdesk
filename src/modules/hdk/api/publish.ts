import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { enqueue, FRESH_SIGN_IN_SEC, isFresh, readSetting, type StaffContext, writeSettingTx } from '@/modules/hdc/api';
import { normalizeDomain } from '../checks';
import { reviewScopeTx } from '../core/approval';
import { articleByNumberTx } from '../core/editor';
import { archiveTx, markTextReadTx, type PublishOutcome as CorePublishOutcome, publishTx } from '../core/publish';
import { cancelScheduleTx, closeFollowUpTx, prepareUrgentTx, scheduleArchiveTx, type ScheduleOutcome, scheduleTx } from '../core/publish-modes';
import { requireLevel } from '../core/levels';
import { levelTx } from '../core/spaces';
import { HdkError } from '../error';
import {
  ALLOWED_DOMAINS_MAX,
  ALLOWED_DOMAINS_SETTING,
  ARTICLE_NUMBER_MAX,
  KB_LEVELS,
  REVISION_MAX,
  SCHEDULE_MAX_AHEAD_MS,
  SCHEDULE_MIN_LEAD_MS,
} from '../pref';

// Модуль hdk, слой api: публикация, архив, "Текст прочитан" и список разрешённых доменов (план M5, задача 4; FR-SOL-04,
// 05, ТЗ 18.10; решения 10, 11, 15). Публикуют и архивируют сотрудники с уровнем 4 в пространстве статьи (с вехи K2,
// задача 3, решение 0211; на этапе 1 роли agent_l2, care, admin): проверка здесь и политиками базы. Задача kb.index ставится после фиксации транзакции: откат публикации не оставляет задачи. Веха K2 (задача 4,
// решения 10-13 плана K2): публикация сразу, по дате, срочной правкой, открытие всем; уровень 4 в пространстве статьи
// проверяет и код, и база.

export type { ScheduleOutcome } from '../core/publish-modes';
/** Итог точки входа публикации: публикация сейчас или назначение даты (веха K2). */
export type PublishOutcome = CorePublishOutcome | ScheduleOutcome;
export type { Finding, Readiness } from '../checks';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

const hasRole = (ctx: StaffContext, roles: readonly string[]) => ctx.actor.type === 'staff' && roles.includes(ctx.actor.staffRole);
/** Сотрудник; уровень в пространстве статьи проверяется в транзакции (requireLevel, levelTx). */
const isStaff = (ctx: StaffContext) => ctx.actor.type === 'staff';

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const versionRef = { number, locale: z.enum(LOCALES), versionId: z.uuid(), revision: z.string().min(1).max(REVISION_MAX) };
const when = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const publishInput = z
  .strictObject({
    ...versionRef,
    confirmFindings: z.boolean(),
    untrustedConfirmed: z.array(z.string().regex(/^[0-9a-f]{32}$/)).max(200).optional(),
    // Веха K2: сразу или по дате (KB-24), срочная правка со вторым сотрудником (KB-44), открыть всем (решение 13).
    mode: z.enum(['now', 'schedule']).optional(),
    scheduledAt: when.optional(),
    urgent: z.boolean().optional(),
    followUpReviewerId: z.uuid().optional(),
    makePublic: z.boolean().optional(),
  })
  .refine((data) => (data.mode === 'schedule') === (data.scheduledAt !== undefined))
  .refine((data) => !data.urgent || (data.followUpReviewerId !== undefined && data.mode !== 'schedule' && !data.makePublic))
  .refine((data) => !(data.makePublic && data.mode === 'schedule'));

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);
/** Имя правила в отказе сторожа базы (RAISE ... USING CONSTRAINT). Ошибку драйвера drizzle оборачивает: смотрим и причину. */
const pgConstraint = (error: unknown): string | undefined => {
  for (const item of [error, error && typeof error === 'object' && 'cause' in error ? (error as { cause: unknown }).cause : undefined])
    if (item && typeof item === 'object' && 'constraint' in item && typeof (item as { constraint: unknown }).constraint === 'string') return (item as { constraint: string }).constraint;
  return undefined;
};
/** Отказы сторожа публичной копии, у которых есть понятная сотруднику причина (миграция 0180, решение 0228). */
const COPY_GUARD_REASONS = { hdk_published_block_steps: 'block_review', hdk_published_slug: 'address' } as const;

/** Время в окне от 5 минут до двух лет вперёд. */
function inWindow(at: Date): boolean {
  const ahead = at.getTime() - Date.now();
  return ahead >= SCHEDULE_MIN_LEAD_MS && ahead <= SCHEDULE_MAX_AHEAD_MS;
}

/** Разрешённые домены ссылок решения (настройка администратора). Нет настройки: пусто, внешние ссылки не публикуются. */
export async function readAllowedDomains(): Promise<string[]> {
  const value = await readSetting(ALLOWED_DOMAINS_SETTING);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && normalizeDomain(item) === item) : [];
}

/**
 * Публикация версии одной транзакцией (ТЗ 18.10): прежняя версия superseded, копия в hdk_published, переводы оригинала
 * outdated, журнал аудита. Не готово (панель готовности, находки без подтверждения, ссылка вне списка, непроверенный
 * файл): итог not_ready с причинами, ничего не меняется. Правило пространства не пройдено, автор версии, первая
 * публикация срочной: not_allowed с причиной. mode schedule: утверждённая версия ждёт своего времени (scheduled).
 */
export async function publishSolution(ctx: StaffContext, input: unknown): Promise<PublishOutcome> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const userId = ctx.actor.userId;
  const data = parse(publishInput, input);
  if (data.scheduledAt && !inWindow(data.scheduledAt)) throw new HdkError('invalid_input');
  const allowedDomains = await readAllowedDomains();
  let result: { outcome: PublishOutcome; articleId: string | null };
  try {
    result = await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number, { lock: true });
      if (!article) return { outcome: { status: 'not_found' } as const, articleId: null };
      if ((await levelTx(tx, article.spaceId)) < KB_LEVELS.publisher) throw new HdkError('forbidden');
      const base = { locale: data.locale, versionId: data.versionId, revision: data.revision, confirmFindings: data.confirmFindings, untrustedConfirmed: data.untrustedConfirmed, allowedDomains };
      if (data.mode === 'schedule') return { outcome: await scheduleTx(tx, article, { ...base, scheduledAt: data.scheduledAt! }), articleId: null };
      let revision = data.revision;
      if (data.urgent) {
        const prep = await prepareUrgentTx(tx, article, { locale: data.locale, versionId: data.versionId, revision, followUpReviewerId: data.followUpReviewerId!, userId });
        if (prep.status === 'urgent_first') return { outcome: { status: 'not_allowed', reason: 'urgent_first' } as const, articleId: null };
        if (prep.status === 'reviewer') throw new HdkError('invalid_input');
        if (prep.status === 'conflict') return { outcome: { status: 'conflict' } as const, articleId: null };
        revision = prep.revision;
      }
      const outcome = await publishTx(tx, article, { ...base, revision, followUpReviewerId: data.urgent ? data.followUpReviewerId! : null, makePublic: data.makePublic === true });
      // Срочная пометка без публикации не остаётся: откат всей транзакции.
      if (data.urgent && outcome.status !== 'published') throw new UrgentRollback(outcome);
      return { outcome, articleId: article.articleId };
    });
  } catch (error) {
    if (error instanceof UrgentRollback) return error.outcome;
    // Второй черновик или вторая опубликованная версия языка (обогнали другой вкладкой): конфликт, а не ошибка (0057).
    if (pgCode(error) === '23505') return { status: 'conflict' };
    // Сторож публичной копии назвал правило: в статье блок, текст которого не прошёл шаги, или адрес не из заголовка.
    const guard = pgConstraint(error);
    if (pgCode(error) === '42501' && guard && guard in COPY_GUARD_REASONS) return { status: 'not_allowed', reason: COPY_GUARD_REASONS[guard as keyof typeof COPY_GUARD_REASONS] };
    // Отказ триггера версии, копии или политики: нет прав.
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  }
  if (result.outcome.status === 'not_found') throw new HdkError('not_found');
  if (result.outcome.status === 'published' && result.articleId) await enqueue('kb.index', { articleId: result.articleId });
  return result.outcome;
}

/** Срочная правка не опубликована: транзакция откатывается вместе с пометкой "срочная", итог отдаётся как есть. */
class UrgentRollback extends Error {
  constructor(readonly outcome: CorePublishOutcome) {
    super('urgent rollback');
  }
}

/** Отмена даты публикации (KB-24): уровень 4 в пространстве статьи, журнал kb.schedule_cancelled. */
export async function cancelSchedule(ctx: StaffContext, input: unknown): Promise<void> {
  if (!isStaff(ctx)) throw new HdkError('forbidden');
  const data = parse(z.strictObject({ number, locale: z.enum(LOCALES), versionId: z.uuid() }), input);
  const outcome = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number, { lock: true });
    if (!article) throw new HdkError('not_found');
    if ((await levelTx(tx, article.spaceId)) < KB_LEVELS.publisher) throw new HdkError('forbidden');
    return cancelScheduleTx(tx, article, data);
  }).catch((error: unknown) => {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  });
  if (outcome === 'conflict') throw new HdkError('conflict');
}

/**
 * Дата архива и статья-замена (KB-24, решение 12): уровень 4 в пространстве статьи; archiveAt null снимает дату. Архив
 * в срок делает задача kb.archive_due. Замена: другая видимая статья.
 */
export async function scheduleArchive(ctx: StaffContext, input: unknown): Promise<void> {
  if (!isStaff(ctx)) throw new HdkError('forbidden');
  const data = parse(z.strictObject({ number, archiveAt: when.nullable(), replacedBy: number.nullable().optional() }), input);
  if (data.archiveAt && !inWindow(new Date(data.archiveAt.getTime() + SCHEDULE_MIN_LEAD_MS))) throw new HdkError('invalid_input');
  await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number, { lock: true });
    if (!article || article.status !== 'active') throw new HdkError('not_found');
    if ((await levelTx(tx, article.spaceId)) < KB_LEVELS.publisher) throw new HdkError('forbidden');
    const replacement = data.replacedBy ? await articleByNumberTx(tx, data.replacedBy) : null;
    if (data.replacedBy && (!replacement || replacement.articleId === article.articleId)) throw new HdkError('invalid_input');
    await scheduleArchiveTx(tx, article, { archiveAt: data.archiveAt, replacedById: replacement?.articleId ?? null, replacedByNumber: replacement?.number ?? null });
  }).catch((error: unknown) => {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  });
}

/** Второй сотрудник закрывает последующую проверку срочной правки (KB-44): уровень рецензента в пространстве статьи. */
export async function closeFollowUp(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const userId = ctx.actor.userId;
  const data = parse(z.strictObject({ reviewId: z.uuid() }), input);
  const outcome = await withActor(ctx.actor, async (tx) => {
    const scope = await reviewScopeTx(tx, data.reviewId);
    if (!scope) return 'not_found' as const;
    if ((await levelTx(tx, scope.spaceId)) < KB_LEVELS.reviewer) throw new HdkError('forbidden');
    return closeFollowUpTx(tx, { reviewId: data.reviewId, userId });
  }).catch((error: unknown) => {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  });
  if (outcome === 'not_found') throw new HdkError('not_found');
  if (outcome === 'not_reviewer') throw new HdkError('forbidden');
  if (outcome === 'conflict') throw new HdkError('conflict');
}

/** Архив (решение 11): клиент теряет решение сразу, старый адрес открывает "Решение больше не действует". */
export async function archiveSolution(ctx: StaffContext, input: unknown): Promise<void> {
  if (!isStaff(ctx)) throw new HdkError('forbidden');
  const data = parse(z.strictObject({ number }), input);
  await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number, { lock: true });
    if (!article) throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.publisher);
    if (!(await archiveTx(tx, article))) throw new HdkError('invalid_input');
  });
}

/** "Текст прочитан" для текста модели (решение 15): ставит автор (уровень 2) в пространстве статьи, запись в журнал. */
export async function markSolutionTextRead(ctx: StaffContext, input: unknown): Promise<{ status: 'read'; revision: string } | { status: 'conflict' }> {
  if (!isStaff(ctx)) throw new HdkError('forbidden');
  const data = parse(z.strictObject(versionRef), input);
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.author);
    const result = await markTextReadTx(tx, article, data);
    return result === 'conflict' ? ({ status: 'conflict' } as const) : ({ status: 'read', revision: result.revision } as const);
  });
}

// --- Настройка администратора: разрешённые домены ссылок (FR-SOL-04) ---

function requireAdmin(ctx: StaffContext): void {
  if (!hasRole(ctx, ['admin'])) throw new HdkError('forbidden');
}

/** Список для экрана настроек. */
export async function allowedDomainsSetting(ctx: StaffContext): Promise<string[]> {
  requireAdmin(ctx);
  return readAllowedDomains();
}

/**
 * Домены через строку, запятую или пробел; адрес превращается в домен, повторы убираются. Неверная строка
 * называется, ничего не сохраняется. Администратор со входом не старше 15 минут, запись в журнал.
 */
export async function saveAllowedDomains(ctx: StaffContext, input: unknown): Promise<{ ok: true; domains: string[] } | { ok: false; invalid: string }> {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdkError('stale_session');
  const { text } = parse(z.strictObject({ text: z.string().max(10_000) }), input);
  const domains: string[] = [];
  for (const item of text.split(/[\s,;]+/).filter(Boolean)) {
    const domain = normalizeDomain(item);
    if (!domain) return { ok: false, invalid: item.slice(0, 100) };
    if (!domains.includes(domain)) domains.push(domain);
  }
  if (domains.length > ALLOWED_DOMAINS_MAX) throw new HdkError('invalid_input');
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, ALLOWED_DOMAINS_SETTING, domains));
  return { ok: true, domains };
}
