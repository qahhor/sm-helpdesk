import 'server-only';
import { parseCdnEnv } from '@/env';
import { createCloudflarePurger } from './cloudflare';
import { createStubPurger, type StubPurger } from './stub';
import type { CdnPurger } from './types';

// Выбор сброса кеша по окружению (веха K3, задача Г1; решение 0233): Cloudflare при паре CLOUDFLARE_ZONE_ID и
// CLOUDFLARE_PURGE_TOKEN, иначе заглушка. Токен читает только фоновый процесс (задача kb.cdn_purge): схема портала
// его не содержит, разбор идёт отдельной схемой parseCdnEnv, как у ключа модели и ключа записи поиска.

let override: CdnPurger | null = null;
let stub: StubPurger | undefined;

export function getCdnPurger(source: Record<string, string | undefined> = process.env): CdnPurger {
  if (override) return override;
  const cfg = parseCdnEnv(source);
  if (cfg.mode === 'cloudflare') return createCloudflarePurger({ zoneId: cfg.zoneId, apiToken: cfg.apiToken });
  return (stub ??= createStubPurger());
}

/** Тесты подменяют сброс кеша (null возвращает выбор по окружению). */
export function setCdnPurgerForTests(purger: CdnPurger | null): void {
  override = purger;
}

export type { CdnPurger, PurgeResult } from './types';
export { createStubPurger, type StubPurger } from './stub';
