import 'server-only';
import { getEnv } from '@/env';
import { LOOPBACK_HOSTS } from '@/security/outbound';
import type { HrmDirectory } from './types';
import { HrmUnavailableError } from './types';
import { createVerifixHrm } from './verifix';

// Модуль hdu: выбор HRM по окружению (план INT1, шаг INT1-6, решение 0436). Пара VERIFIX_CLIENT_ID и
// VERIFIX_CLIENT_SECRET включает Verifix; без пары HRM выключен и не делает ни одного сетевого запроса.

const disabled: HrmDirectory = {
  enabled: false,
  async check() {
    throw new HrmUnavailableError('not_connected');
  },
  async workdays() {
    throw new HrmUnavailableError('not_connected');
  },
  async sendKpi() {
    throw new HrmUnavailableError('not_connected');
  },
};

const shared = globalThis as typeof globalThis & { __hubTestHrm?: HrmDirectory | null };

export function getHrm(): HrmDirectory {
  if (shared.__hubTestHrm) return shared.__hubTestHrm;
  const env = getEnv();
  if (!env.VERIFIX_CLIENT_ID || !env.VERIFIX_CLIENT_SECRET) return disabled;
  return createVerifixHrm({
    url: env.VERIFIX_URL,
    clientId: env.VERIFIX_CLIENT_ID,
    clientSecret: env.VERIFIX_CLIENT_SECRET,
    filialId: env.VERIFIX_FILIAL_ID,
    allowLoopback: LOOPBACK_HOSTS.has(new URL(env.HUB_URL).hostname),
  });
}

/** Подменяет HRM в тестах. null возвращает настоящую реализацию. */
export function setHrmForTests(hrm: HrmDirectory | null): void {
  shared.__hubTestHrm = hrm;
}

export { MemoryHrm } from './memory';
export { type HrmDirectory, type HrmFailure, type HrmKpiRow, type HrmWorkday, HrmUnavailableError } from './types';
