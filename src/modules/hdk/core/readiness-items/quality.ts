import 'server-only';
import type { ReadinessItem } from './index';

// Пункт готовности "проверка качества" (веха K5, задача 0; KB-10, решение 15 плана K5). Задача 0 ставит пункт в
// перечень READINESS_ITEMS выполненным; проверку пишет поток В. Пункт предупреждает, публикацию не закрывает (решение
// 15).

export const qualityItem: ReadinessItem = {
  key: 'quality',
  check: async () => ({ ok: true, blocking: false }),
};
