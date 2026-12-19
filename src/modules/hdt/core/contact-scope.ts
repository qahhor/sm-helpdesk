import 'server-only';
import * as z from 'zod';
import { readSettings } from '@/modules/hdc/api';
import { PILOT_ORGS_SETTING, PILOT_ORGS_MAX } from '../pref';

/** Отдельный явный список CC1 не расширяет пилот удержания. Ошибочная настройка закрывает доступ. */
export function contactIds(settings: Map<string, unknown>) {
  const independent = settings.has('cc1.org_ids');
  const parsed = z
    .array(z.uuid().toLowerCase())
    .max(independent ? 10000 : PILOT_ORGS_MAX)
    .safeParse(settings.get(independent ? 'cc1.org_ids' : PILOT_ORGS_SETTING));
  return parsed.success ? [...new Set(parsed.data)] : [];
}
export async function contactOrgIds() {
  return contactIds(await readSettings(['cc1.org_ids', PILOT_ORGS_SETTING]));
}
