import 'server-only';
import { getTranslations } from 'next-intl/server';
import { chatsBoard, chatsBoardStamp, type ChatsBoard } from '@/modules/hdt/api/chats-board';
import type { StaffContext } from '@/modules/hdu/api';
import { GROUPS, type ChatRow } from './inbox';

// В браузер не передаём идентификаторы сотрудников и служебные поля маршрутизации.
export function boardRows(board: ChatsBoard, visitor: string): ChatRow[] {
  return GROUPS.flatMap((group) => board[group].map((item) => ({
    group,
    number: item.number,
    name: item.visitor ? visitor : item.orgName,
    contact: item.authorName,
    title: item.title,
    preview: item.preview,
    lastAuthor: item.lastAuthor,
    since: (item.lastMessageOn ?? item.createdOn).getTime(),
    due: item.firstRespondedOn ? null : (item.firstResponseDueOn?.getTime() ?? null),
    soon: item.soonOn?.getTime() ?? null,
  })));
}

export async function loadInbox(staff: StaffContext, stamp?: string, query = '') {
  // Отметка до чтения: изменение во время подготовки попадёт в следующий опрос.
  const next = await chatsBoardStamp(staff);
  if (next === stamp) return null;
  const t = await getTranslations('agent.chats');
  const board = await chatsBoard(staff,query,t('visitor'));
  return {
    query, limited: board.limited, stamp: next, me: board.me, online: t('online', { count: board.online }),
    rows: boardRows(board, t('visitor')), now: Date.now(),
  };
}

export type InboxData = NonNullable<Awaited<ReturnType<typeof loadInbox>>>;
