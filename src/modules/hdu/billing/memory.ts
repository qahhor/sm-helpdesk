import type { BillingDirectory, BillingInstance, BillingInstanceSummary } from './types';
import { BillingUnavailableError } from './types';

// Модуль hdu: заглушка биллинга Smartup для тестов и стенда (план INT1, решение 0433). Данные придуманы, денег нет.
// failWith заставляет следующие вызовы падать с этим кодом; calls считает вызовы.

export class MemoryBilling implements BillingDirectory {
  readonly enabled = true;
  readonly instances = new Map<number, BillingInstance>();
  failWith: 'unavailable' | 'refused' | null = null;
  readonly calls: { op: 'search' | 'read'; arg: string | number }[] = [];

  add(instance: Partial<BillingInstance> & { instanceId: number; name: string }): BillingInstance {
    const full: BillingInstance = {
      code: null,
      stateName: 'Активный',
      categoryName: null,
      tin: null,
      url: null,
      licenceEndOn: null,
      stateCode: 'A',
      versionName: null,
      serverOnline: null,
      clientPersonId: null,
      salesManager: null,
      onboardingManager: null,
      responsibleManager: null,
      activityTypes: null,
      licences: [],
      ...instance,
    };
    this.instances.set(full.instanceId, full);
    return full;
  }

  async search(query: string): Promise<BillingInstanceSummary[]> {
    this.calls.push({ op: 'search', arg: query });
    if (this.failWith) throw new BillingUnavailableError(this.failWith);
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return [...this.instances.values()]
      .filter((i) => i.name.toLowerCase().includes(q) || i.tin === q)
      .slice(0, 20)
      .map(({ instanceId, name, code, stateName, categoryName, tin, url, licenceEndOn }) => ({ instanceId, name, code, stateName, categoryName, tin, url, licenceEndOn }));
  }

  async read(instanceId: number): Promise<BillingInstance | null> {
    this.calls.push({ op: 'read', arg: instanceId });
    if (this.failWith) throw new BillingUnavailableError(this.failWith);
    return this.instances.get(instanceId) ?? null;
  }
}
