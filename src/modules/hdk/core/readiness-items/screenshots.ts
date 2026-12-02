import 'server-only';
import type { ReadinessItem } from './index';

// Пункт готовности "снимки из старой версии Smartup" (веха K5, задача 0; UX-W-19, решение 19 плана K5). Задача 0 ставит
// пункт в перечень READINESS_ITEMS выполненным; проверку пишет поток Г. Пункт предупреждает, публикацию не закрывает
// (решение 19).

export const screenshotsItem: ReadinessItem = {
  key: 'screenshots',
  check: async () => ({ ok: true, blocking: false }),
};
