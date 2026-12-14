import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { cleanupAuthRows as cleanupCore } from '../core/maintenance';
import { HduError } from '../error';

// Обслуживание из команды консоли hub (проверка main, Q8). Только актор system.

export function cleanupAuthRows(actor: SystemActor, now?: Date): Promise<{ sessions: number; verifications: number; links: number; invitations: number }> {
  if (actor?.type !== 'system') throw new HduError('forbidden');
  return cleanupCore(now);
}
