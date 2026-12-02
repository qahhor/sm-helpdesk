import 'server-only';
import type { ReadinessItem } from './index';

// Пункт готовности "ссылки статьи" (веха K5, задача 0; UX-W-19, решение 18 плана K5). Задача 0 ставит пункт в перечень
// READINESS_ITEMS выполненным; проверку пишет поток Г. Пункт предупреждает, публикацию не закрывает (решение 18).

export const linksItem: ReadinessItem = {
  key: 'links',
  check: async () => ({ ok: true, blocking: false }),
};
