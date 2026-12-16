import 'server-only';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { orgSummaries } from '@/modules/hdu/api/staff-lookup';
import { type AvailabilityRow, availabilityRowsTx, chatsStampTx, type LiveChatRow, liveChatsTx } from '../core/live-assign';
import { requireStaff } from '../guard';
import { LIVE_LINE_ROLES, LIVE_SEEN_TIMEOUT_MIN, MAX_LIVE_CHATS_DEFAULT } from '../pref';
import { canGoLive } from './availability';
import { logFailure } from '../guard';

// Модуль hdt, слой api: раздел "Чаты" рабочего места (веха C3, ТЗ 19.14; план C3, решение 12). Отдельный файл: его
// берут только страницы, фоновый процесс его не тянет.
/** visitor: посетитель сайта в "Неопознанных" (веха C4, макет 19.14 "Посетитель"). */
export type LiveChatItem = Omit<LiveChatRow, 'orgId'> & { orgName: string; visitor: boolean };
export type ChatsBoard = {
  waiting: LiveChatItem[];
  mine: LiveChatItem[];
  ai: LiveChatItem[];
  me: { status: AvailabilityRow['status']; maxLiveChats: number; liveChats: number; canGoLive: boolean };
  online: number;
};

/**
 * Раздел "Чаты" (ТЗ 19.14; план C3, решение 12): ждут ответа (помощник передал, исполнителя нет), мои (живые у меня),
 * очередь AI (сейчас отвечает помощник); моё состояние и предел; сколько сотрудников на линии.
 */
export async function chatsBoard(ctx: StaffContext): Promise<ChatsBoard> {
  const { rows, availability } = await withActor(ctx.actor, async (tx) => ({ rows: await liveChatsTx(tx, 200), availability: await availabilityRowsTx(tx, { activeOr: ctx.actor.userId }) }));
  const orgs = await orgSummaries(ctx, [...new Set(rows.map((r) => r.orgId))]).catch(logFailure('chats.org_names_failed', new Map<string, { name: string }>()));
  const item = ({ orgId, ...rest }: LiveChatRow): LiveChatItem => ({ ...rest, orgName: orgs.get(orgId)?.name ?? '', visitor: orgId === SERVICE_ORG_ID });
  // Ждущие и очередь AI своей линии (решение 5): администратор видит все линии.
  const role = ctx.actor.staffRole;
  const mineLine = (r: LiveChatRow) => role === 'admin' || (LIVE_LINE_ROLES[r.queue as 'l1' | 'l2' | 'care' | 'sales'] ?? []).includes(role);
  const own = availability.find((a) => a.userId === ctx.actor.userId);
  const border = Date.now() - LIVE_SEEN_TIMEOUT_MIN * 60_000;
  return {
    waiting: rows.filter((r) => !r.assigneeId && r.aiState !== 'active' && mineLine(r)).map(item),
    mine: rows.filter((r) => r.assigneeId === ctx.actor.userId).map(item),
    ai: rows.filter((r) => !r.assigneeId && r.aiState === 'active' && mineLine(r)).map(item),
    me: { status: own?.status ?? 'offline', maxLiveChats: own?.maxLiveChats ?? MAX_LIVE_CHATS_DEFAULT, liveChats: own?.liveChats ?? 0, canGoLive: canGoLive(ctx.actor.staffRole) },
    online: availability.filter((a) => a.status === 'online' && (a.seenOn?.getTime() ?? 0) >= border).length,
  };
}

/** Отметка раздела "Чаты" для опроса страницы (HDT2, М20): лёгкий запрос вместо перерисовки страницы каждые 10 с. */
export async function chatsBoardStamp(ctx: StaffContext): Promise<string> {
  requireStaff(ctx);
  return withActor(ctx.actor, chatsStampTx);
}
