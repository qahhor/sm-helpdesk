'use client';

import { useEffect } from 'react';
import { SETTLE_MS, WORKSPACE_API, workspacePost } from '@/ui/agent/workspace-requests';

/**
 * Ставит отметку "просмотрено", когда страница обращения показана в браузере. На экране ничего не рисует.
 * Отметки "новое" на странице уже посчитаны по прежнему визиту, поэтому до следующего открытия они остаются.
 * Обычный запрос к /api/agent/seen, а не действие сервера: не стоит в очереди действий сотрудника (план IMP2, решение 3).
 * Уходит после паузы открытия страницы (SETTLE_MS) и при уходе со страницы не отменяется: страницу уже показали.
 */
export function SeenMark({ ticketId }: { ticketId: string }) {
  useEffect(() => {
    window.setTimeout(() => void workspacePost(WORKSPACE_API.seen, { ticketId }).catch(() => undefined), SETTLE_MS);
  }, [ticketId]);
  return null;
}
