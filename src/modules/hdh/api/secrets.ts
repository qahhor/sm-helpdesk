import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { resealAccountSecrets as reseal } from '../core/secrets';

// Модуль hdh, слой api: перешифровка секретов аккаунтов каналов текущим ключом (команда hub secrets:reseal; решение
// 0340). Только система.

export function resealAccountSecrets(actor: SystemActor): Promise<{ resealed: number; failed: string[] }> {
  if (actor?.type !== 'system') throw new Error('Перешифровку выполняет только система');
  return reseal(actor);
}
