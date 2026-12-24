import 'server-only';
import { type SettingDef, type SwitchDef, valueDefs } from '@/modules/hdc/api';
import { COMPETITOR_WORDS_SETTING } from '../client-health';
import { PREVENTION, preventionInput } from '../core/care-observation';
import { CC1_FUNCTIONS, NPS_SURVEY, RETENTION_ATTACHMENTS, RETENTION_TICKETS } from '../functions';
import {
  AI_REPLY_LIMITS_SETTING, AUTOCLOSE_RESOLVED_SETTING, AUTOCLOSE_WAITING_SETTING, CALLBACK_SLA_SETTING, LIVE_SLA_SETTING, NOTIFY_SOON_SETTING, PICKUP_SETTING,
  PILOT_ORGS_SETTING, REOPEN_DAYS_SETTING, RESOLUTION_TARGET_SETTING, SALES_SLA_SETTING, UNIDENTIFIED_BIND_SETTING, UPDATE_DUE_SETTING, WAIT_GAME_SETTING, WAITING_REMINDER_SETTING,
} from '../pref';
import { CARE_PILOT_SETTING, parseConfig } from './client-care';
import { parseWaitGame } from './timings';

// Настройки модуля hdt для реестра (решение 0658). Простые выключатели описаны в ../functions.ts.

const SLA = '/agent/settings/sla';
const off = { kind: 'switch', owner: 'hdt', fallback: false } as const;

export const WAIT_GAME: SwitchDef = { ...off, key: 'waitGame', group: 'clients', code: WAIT_GAME_SETTING, sensitive: false, edit: 'screen', screen: SLA, on: (raw) => parseWaitGame(raw).enabled };
export const CARE_PILOT: SwitchDef = { ...off, key: 'carePilot', group: 'clients', code: CARE_PILOT_SETTING, sensitive: false, edit: 'screen', screen: '/agent/client-care', on: (raw) => parseConfig(raw).enabled };
export const CARE_PREVENTION: SwitchDef = {
  ...off, key: 'carePrevention', group: 'clients', code: PREVENTION, sensitive: false, edit: 'screen', screen: '/agent/client-care/prevention',
  on: (raw) => {
    const data = preventionInput.safeParse(raw).data;
    return data !== undefined && (data.seats || data.logins || data.calendar);
  },
};

export const HDT_SETTINGS: readonly SettingDef[] = [
  NPS_SURVEY, WAIT_GAME, CARE_PILOT, CARE_PREVENTION,
  RETENTION_ATTACHMENTS, RETENTION_TICKETS, ...CC1_FUNCTIONS,
  ...valueDefs('hdt', {
    'cc1.org_ids': null,
    // Три срока без экрана: поля на экране сроков предлагает план HDR2.
    [LIVE_SLA_SETTING]: null,
    [CALLBACK_SLA_SETTING]: null,
    [UNIDENTIFIED_BIND_SETTING]: null,
    [SALES_SLA_SETTING]: SLA,
    [PICKUP_SETTING]: SLA,
    // Поле появится на экране сроков вместе с вкладкой "Напоминания и автозакрытие" (план HDR2, 1.1).
    [NOTIFY_SOON_SETTING]: null,
    [UPDATE_DUE_SETTING]: SLA,
    [WAITING_REMINDER_SETTING]: SLA,
    [AUTOCLOSE_RESOLVED_SETTING]: SLA,
    [AUTOCLOSE_WAITING_SETTING]: SLA,
    [REOPEN_DAYS_SETTING]: null,
    [AI_REPLY_LIMITS_SETTING]: '/agent/settings/ai?tab=replyLimits',
    [PILOT_ORGS_SETTING]: '/agent/metrics/pilot',
    [RESOLUTION_TARGET_SETTING]: '/agent/metrics/pilot',
    [COMPETITOR_WORDS_SETTING]: '/agent/metrics/clients',
  }),
];
