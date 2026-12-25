import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { type Locale, LOCALES } from '@/i18n/locales';
import { permissionGuard, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { cursorOrThrow, pageOf } from '../core/list-page';
import { deleteRedirectTx, insertRedirectTx, type RedirectListRow, redirectsTx, redirectTakenTx } from '../core/redirects-admin';
import { HdkError, mapDbError, parseOrThrow } from '../error';
import { oldHelpPath, redirectTarget } from '../redirect-address';

// Модуль hdk, слой api: прежние адреса справки (план HDK3, Ж2; решение 0676). Видит, добавляет и удаляет только администратор
// портала, это же держат политики миграции 0623. Цель не правится: строку удаляют и добавляют новую, в журнале остаются
// обе записи. Видна ли цель посетителю, решает чтение адреса (api/public.ts, publicRedirect).

export type { RedirectListRow } from '../core/redirects-admin';

const REDIRECTS_PAGE = 100;
const guard = permissionGuard(HdkError);
const LOCALE = z.enum(LOCALES).default('ru');
const listInput = z.strictObject({ q: z.string().trim().max(100).optional(), after: z.string().max(100).optional(), locale: LOCALE });
const address = z.string().trim().min(1).max(500);
const addInput = z.strictObject({ from: address, to: address });
const deleteInput = z.strictObject({ redirectId: z.uuid() });

const hosts = () => [new URL(getEnv().HUB_URL).host];
/** Цель для журнала: номер статьи или путь. */
const targetOf = (row: Pick<RedirectListRow, 'to'>) => ('path' in row.to ? row.to.path : row.to.number);

export async function redirectsPage(ctx: StaffContext, input: unknown = {}): Promise<{ rows: RedirectListRow[]; next: string | null }> {
  const actor = guard(ctx, 'settings.manage');
  const data = parseOrThrow(listInput, input);
  const after = cursorOrThrow(data.after, 'uuid');
  return withActor(actor, async (tx) =>
    pageOf(await redirectsTx(tx, { ...(data.q ? { q: data.q } : {}), locale: data.locale as Locale, ...(after ? { after } : {}), limit: REDIRECTS_PAGE + 1 }), REDIRECTS_PAGE, (row) => row.redirectId));
}

/** Новый адрес. Занятый адрес и цепочка перенаправлений: конфликт; статьи с таким номером нет: не найдено. */
export async function addRedirect(ctx: StaffContext, input: unknown): Promise<{ redirectId: string }> {
  const actor = guard(ctx, 'settings.manage');
  const data = parseOrThrow(addInput, input);
  const from = oldHelpPath(data.from, hosts());
  const target = redirectTarget(data.to, hosts());
  if (!from || !target || ('path' in target && target.path === from)) throw new HdkError('invalid_input');
  try {
    return await withActor(actor, async (tx) => {
      if (await redirectTakenTx(tx, from, 'path' in target ? target.path : null)) throw new HdkError('conflict');
      let to: { articleId: string } | { path: string };
      if ('path' in target) to = target;
      else {
        const article = await articleByNumberTx(tx, target.article);
        if (!article) throw new HdkError('not_found');
        to = { articleId: article.articleId };
      }
      const redirectId = await insertRedirectTx(tx, from, to);
      await writeAudit(tx, { action: 'kb.redirect_added', objectType: 'kb_redirect', objectId: redirectId, diff: { from, to: 'path' in target ? target.path : target.article } });
      return { redirectId };
    });
  } catch (error) {
    mapDbError(error, { '23505': 'conflict' });
  }
}

export async function deleteRedirect(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = guard(ctx, 'settings.manage');
  const { redirectId } = parseOrThrow(deleteInput, input);
  await withActor(actor, async (tx) => {
    const [row] = await redirectsTx(tx, { redirectId, locale: 'ru', limit: 1 });
    if (!row || !(await deleteRedirectTx(tx, redirectId))) throw new HdkError('not_found');
    await writeAudit(tx, { action: 'kb.redirect_deleted', objectType: 'kb_redirect', objectId: redirectId, diff: { from: row.from, to: targetOf(row), hits: row.hits } });
  });
}
