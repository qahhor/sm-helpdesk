import { parseLinkCheckEnv } from '@/env';
import { createGuardedLinkProbe } from './guarded';
import { createStubLinkProbe, type StubLinkProbe } from './stub';
import type { LinkProbe } from './types';

// Выбор пробы внешних ссылок по окружению (веха K5, задача 12; ответ владельца 0245): KB_LINK_CHECK=external включает
// настоящую проверку через src/security/outbound.ts, иначе заглушка без сети. Переменную читает только фоновый
// процесс (задача kb.links): страницы пробу не вызывают.

/** Срок одной пробы (ответ владельца 0245). */
export const LINK_PROBE_TIMEOUT_MS = 5000;

let override: LinkProbe | null = null;
let stub: StubLinkProbe | undefined;
let guarded: LinkProbe | undefined;

export function getLinkProbe(source: Record<string, string | undefined> = process.env): LinkProbe {
  if (override) return override;
  if (parseLinkCheckEnv(source).mode === 'external') return (guarded ??= createGuardedLinkProbe({ allowLoopback: false, timeoutMs: LINK_PROBE_TIMEOUT_MS }));
  return (stub ??= createStubLinkProbe());
}

/** Тесты подменяют пробу (null возвращает выбор по окружению). */
export function setLinkProbeForTests(probe: LinkProbe | null): void {
  override = probe;
}

export { createGuardedLinkProbe, type GuardedLinkProbeConfig } from './guarded';
export { createStubLinkProbe, type StubLinkProbe } from './stub';
export type { LinkProbe, ProbeResult, ProbeState } from './types';
