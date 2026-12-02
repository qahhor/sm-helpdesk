import { parseLinkCheckEnv } from '@/env';
import { createGuardedLinkProbe } from './guarded';
import type { LinkProbe } from './types';

// Выбор пробы внешних ссылок по окружению (веха K5, задача 12; ответ владельца 0245): KB_LINK_CHECK=external включает
// настоящую проверку через src/security/outbound.ts, иначе проба без сети отвечает skipped: ссылка не проверялась
// (решение 0244, B-I5; раньше заглушка писала "работает, 200" ссылкам, которые никто не проверял). Заглушка с заданными
// ответами только для тестов (setLinkProbeForTests). Переменную читает только фоновый процесс (задача kb.links).

/** Срок одной пробы (ответ владельца 0245). */
export const LINK_PROBE_TIMEOUT_MS = 5000;

let override: LinkProbe | null = null;
let guarded: LinkProbe | undefined;

/** Проба без сети: внешние ссылки не запрашиваются и не считаются ни рабочими, ни нерабочими. */
const DISABLED: LinkProbe = { probe: async () => ({ state: 'skipped', httpStatus: null, locationHost: null }) };

export function getLinkProbe(source: Record<string, string | undefined> = process.env): LinkProbe {
  if (override) return override;
  if (parseLinkCheckEnv(source).mode === 'external') return (guarded ??= createGuardedLinkProbe({ allowLoopback: false, timeoutMs: LINK_PROBE_TIMEOUT_MS }));
  return DISABLED;
}

/** Тесты подменяют пробу (null возвращает выбор по окружению). */
export function setLinkProbeForTests(probe: LinkProbe | null): void {
  override = probe;
}

export { createGuardedLinkProbe, type GuardedLinkProbeConfig } from './guarded';
export { createStubLinkProbe, type StubLinkProbe } from './stub';
export type { LinkProbe, ProbeResult, ProbeState } from './types';
