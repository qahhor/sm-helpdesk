import 'server-only';
import type { ReadinessItem } from './index';

// Пункт готовности "термины глоссария" (веха K5, задача 0; UX-W-15, решения 9 и 10 плана K5). Задача 0 ставит пункт в
// перечень READINESS_ITEMS выполненным; проверку пишет поток Б. Пункт предупреждает, публикацию не закрывает (решение
// 10).

export const glossaryItem: ReadinessItem = {
  key: 'glossary',
  check: async () => ({ ok: true, blocking: false }),
};
