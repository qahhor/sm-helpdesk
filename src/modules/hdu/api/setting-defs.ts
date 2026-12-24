import 'server-only';
import type { SettingDef, SwitchDef } from '@/modules/hdc/api';
import { HRM_KPI_EXPORT_SETTING, STAFF_SECOND_FACTOR_SETTING } from '../pref';

// Настройки модуля hdu для реестра (решение 0658). Второй фактор меняют на экране сотрудников: включение завершает
// сессии без кода, а на рабочем адресе он обязателен (решение 0656).

export const STAFF_SECOND_FACTOR: SwitchDef = {
  kind: 'switch', key: 'staffSecondFactor', group: 'team', code: STAFF_SECOND_FACTOR_SETTING, owner: 'hdu', fallback: false, sensitive: true, edit: 'screen', screen: '/agent/settings/staff',
};
export const HRM_KPI_EXPORT: SwitchDef = {
  kind: 'switch', key: 'hrmKpiExport', group: 'team', code: HRM_KPI_EXPORT_SETTING, owner: 'hdu', fallback: false, sensitive: true, edit: 'here', screen: '/agent/settings/hrm',
};
export const HDU_SETTINGS: readonly SettingDef[] = [STAFF_SECOND_FACTOR, HRM_KPI_EXPORT];
