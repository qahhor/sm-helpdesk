import 'server-only';
import type { ClientActor, StaffActor } from '@/db/with-actor';
import { loadClientAccess } from '../core/orgs';
import { findStaff } from '../core/staff';

/** Задание хранит исходную организацию. Роль и действующий доступ восстанавливаются перед чтением. */
export async function resolveExportReader(owner: { requestedBy: string; actorKind: 'client' | 'staff'; orgId: string | null }): Promise<ClientActor | StaffActor | null> {
  const userId = owner.requestedBy;
  if (owner.actorKind === 'staff') {
    const staff = await findStaff(userId);
    return staff?.state === 'active' && staff.role !== 'agent_bot' ? { type: 'staff', userId, staffRole: staff.role } : null;
  }
  const access = await loadClientAccess(userId);
  const org = access.orgs.find((item) => item.orgId === owner.orgId);
  return org ? { type: 'client', userId, orgId: org.orgId, orgRole: org.role } : null;
}
