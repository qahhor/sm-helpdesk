import 'server-only';
import { compileSearch } from '@/lib/search';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { orgSummaries } from '@/modules/hdu/api/staff-lookup';
import { namesOf } from '@/modules/hdu/api/members';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { calendarFor, soonFrom } from '../core/sla';
import { type AvailabilityRow, availabilityRowsTx, chatsStampTx, type LiveChatRow, liveChatsTx } from '../core/live-assign';
import { requireStaff } from '../guard';
import { LIVE_LINE_ROLES, LIVE_SEEN_TIMEOUT_MIN, MAX_LIVE_CHATS_DEFAULT } from '../pref';
import { canGoLive } from './availability';
import { logFailure } from '../guard';

// Модуль hdt, слой api: раздел "Чаты" рабочего места (веха C3, ТЗ 19.14; план C3, решение 12). Отдельный файл: его
// берут только страницы, фоновый процесс его не тянет.
/** visitor: посетитель сайта в "Неопознанных" (веха C4, макет 19.14 "Посетитель"). */
export type LiveChatItem = Omit<LiveChatRow, 'orgId' | 'authorId'> & {
  orgName: string;
  authorName: string;
  visitor: boolean;
  /** С какого момента срок первого ответа близок (FR-SLA-06): до него таймер спокоен. */
  soonOn: Date | null;
};
export type ChatsBoard = {
  waiting: LiveChatItem[];
  mine: LiveChatItem[];
  ai: LiveChatItem[];
  me: { status: AvailabilityRow['status']; maxLiveChats: number; liveChats: number; canGoLive: boolean };
  online: number;
  limited: boolean;
};

/**
 * Раздел "Чаты" (ТЗ 19.14; план C3, решение 12): ждут ответа (помощник передал, исполнителя нет), мои (живые у меня),
 * очередь AI (сейчас отвечает помощник); моё состояние и предел; сколько сотрудников на линии.
 */
export async function chatsBoard(ctx: StaffContext, query = '', visitor = ''): Promise<ChatsBoard> {
  requireStaff(ctx);
  const role = ctx.actor.staffRole;
  const mineLine = (r: LiveChatRow) => role === 'admin' || (LIVE_LINE_ROLES[r.queue as keyof typeof LIVE_LINE_ROLES] ?? []).includes(role);
  const [availability, config] = await Promise.all([
    withActor(ctx.actor,tx=>availabilityRowsTx(tx, { activeOr: ctx.actor.userId })),
    loadSlaConfigForRequest(ctx.actor),
  ]);
  const terms = query.trim().slice(0,100).split(/\s+/u).filter(Boolean).map(term => ({
    ref: /^(?:#|SUP-)\d+$/i.test(term) ? Number(term.replace(/\D/g,'')) : null,
    name: compileSearch(term,'name'), text: compileSearch(term),
  }));
  const matches: LiveChatItem[] = [];
  let after: number | undefined;
  // Читаем следующие порции, пока после проверки линии и подписей не наберётся экран.
  while (matches.length <= 200) {
    const batch: LiveChatRow[] = await withActor(ctx.actor,tx=>liveChatsTx(tx,200,after));
    const visible = batch.filter(r=> r.assigneeId ? r.assigneeId === ctx.actor.userId : mineLine(r));
    const [orgs, authors] = await Promise.all([
      orgSummaries(ctx,[...new Set(visible.map(r=>r.orgId))]).catch(logFailure('chats.org_names_failed',new Map<string,{name:string}>())),
      namesOf(ctx.actor,visible.filter(r=>r.orgId !== SERVICE_ORG_ID).map(r=>r.authorId)).catch(logFailure('chats.author_names_failed',new Map<string,string>())),
    ]);
    for (const {orgId,authorId,...rest} of visible) {
      const guest = orgId === SERVICE_ORG_ID;
      const orgName = guest ? visitor : orgs.get(orgId)?.name ?? '';
      const authorName = guest ? '' : authors.get(authorId) ?? '';
      if (terms.every(({ref,text,name})=>ref !== null ? ref === rest.number :
        text(['SUP-'+rest.number,rest.title,rest.preview].join(' ')) !== null || name(orgName+' '+authorName) !== null)) {
        matches.push({...rest,orgName,authorName,visitor:guest,soonOn:soonFrom(rest.slaStartOn,rest.firstResponseDueOn,calendarFor(config,rest.priority))});
      }
    }
    if (batch.length < 200) break;
    after = batch.at(-1)!.number;
  }
  const rows = matches.slice(0,200);
  const own = availability.find((a) => a.userId === ctx.actor.userId);
  const border = Date.now() - LIVE_SEEN_TIMEOUT_MIN * 60_000;
  return {
    limited: matches.length > 200,
    waiting: rows.filter((r) => !r.assigneeId && r.aiState !== 'active'),
    mine: rows.filter((r) => r.assigneeId === ctx.actor.userId),
    ai: rows.filter((r) => !r.assigneeId && r.aiState === 'active'),
    me: { status: own?.status ?? 'offline', maxLiveChats: own?.maxLiveChats ?? MAX_LIVE_CHATS_DEFAULT, liveChats: own?.liveChats ?? 0, canGoLive: canGoLive(ctx.actor.staffRole) },
    online: availability.filter((a) => a.status === 'online' && (a.seenOn?.getTime() ?? 0) >= border).length,
  };
}

/** Отметка раздела "Чаты" для опроса страницы (HDT2, М20): лёгкий запрос вместо перерисовки страницы каждые 10 с. */
export async function chatsBoardStamp(ctx: StaffContext): Promise<string> {
  requireStaff(ctx);
  return withActor(ctx.actor, chatsStampTx);
}
