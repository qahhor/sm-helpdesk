import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { translationWorkTx, type TranslationWorkRow } from '../core/kb-list';
import { cursorOrThrow, pageOf } from '../core/list-page';
import { spaceByCodeTx } from '../core/spaces';
import { HdkError } from '../error';
import { KB_LIST_LIMIT, SPACE_CODE_PATTERN, TRANSLATION_LIST_KINDS } from '../pref';

// Модуль hdk, слой api: списки "Нужен перевод", "Устарели" и "Машинные" (веха K5, поток А, задача 3; KB-22, SK3 шаг 1;
// решение 4 плана K5). Видит любой сотрудник; строки только пространств, где у него уровень не ниже 1 (политики базы).
// Фильтры из адреса страницы проходят схему; пользователь и организация не берутся из запроса. Модель не вызывается:
// перевод начинает человек со страницы статьи.

export type { TranslationWorkRow } from '../core/kb-list';

const input = z.strictObject({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(TRANSLATION_LIST_KINDS),
  locale: z.enum(LOCALES).optional(),
  spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
  after: z.string().max(100).optional(),
});

/** Список одного вида, первая страница. Пространство не видно сотруднику: пусто, как у чужой статьи. */
export async function listTranslationWork(ctx: StaffContext, value: unknown): Promise<TranslationWorkRow[]> {
  return (await translationWorkPage(ctx, value)).rows;
}

/** Страница списка после курсора after (план HDK3, Ж3); next: курсор следующей или null. */
export async function translationWorkPage(ctx: StaffContext, value: unknown): Promise<{ rows: TranslationWorkRow[]; next: string | null }> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = input.safeParse(value);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  const after = cursorOrThrow(data.after, 'translation');
  return withActor(ctx.actor, async (tx) => {
    const space = data.spaceCode ? await spaceByCodeTx(tx, data.spaceCode) : null;
    if (data.spaceCode && !space) return { rows: [], next: null };
    const found = await translationWorkTx(tx, { ...(data.q ? {q:data.q} : {}), kinds: [data.kind], ...(data.locale ? { locale: data.locale } : {}), ...(space ? { spaceId: space.spaceId } : {}), ...(after ? { after } : {}), limit: KB_LIST_LIMIT + 1 });
    return pageOf(found, KB_LIST_LIMIT, (row) => `${row.number}.${row.locale}`);
  });
}
