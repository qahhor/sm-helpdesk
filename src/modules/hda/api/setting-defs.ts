import 'server-only';
import { type ModeDef, type SettingDef, type SwitchDef, valueDefs } from '@/modules/hdc/api';
import { AGENT_SETTINGS, AI_DAILY_LIMIT_SETTING, AI_DEFAULTS, AI_FREE_MODES, AI_KB_PUBLIC_BUDGET_SETTING, AI_SETTINGS, CANDIDATE_DEFAULTS, CANDIDATE_SETTINGS } from '../pref';

// Настройки модуля hda для реестра (решение 0658).

const AI = '/agent/settings/ai';
const base = { owner: 'hda', group: 'ai', sensitive: true, screen: AI } as const;

export const AI_FIRST_LINE: SwitchDef = { ...base, kind: 'switch', key: 'aiFirstLine', code: AI_SETTINGS.enabled, fallback: AI_DEFAULTS.enabled, edit: 'here' };
export const AI_TRIAGE: SwitchDef = { ...base, kind: 'switch', key: 'aiTriage', code: AI_SETTINGS.triageEnabled, fallback: AI_DEFAULTS.triageEnabled, edit: 'here' };
export const AI_NEW_ORGS: SwitchDef = { ...base, kind: 'switch', key: 'aiNewOrgs', code: AI_SETTINGS.newOrgDefault, fallback: AI_DEFAULTS.newOrgDefault, edit: 'here' };
export const AI_FREE: ModeDef = { ...base, kind: 'mode', key: 'aiFree', code: AI_SETTINGS.freeMode, options: AI_FREE_MODES, fallback: AI_DEFAULTS.freeMode, edit: 'screen', screen: `${AI}?tab=free` };
export const AI_ACTIONS: SwitchDef = { ...base, kind: 'switch', key: 'aiActions', code: AI_SETTINGS.readActions, fallback: AI_DEFAULTS.readActions, edit: 'screen', screen: `${AI}?tab=free` };
export const AI_CANDIDATES: SwitchDef = { ...base, kind: 'switch', key: 'aiCandidates', code: CANDIDATE_SETTINGS.enabled, fallback: CANDIDATE_DEFAULTS.enabled, edit: 'here', screen: `${AI}?tab=candidates` };

export const HDA_SETTINGS: readonly SettingDef[] = [
  AI_FIRST_LINE,
  AI_TRIAGE,
  AI_NEW_ORGS,
  AI_FREE,
  AI_ACTIONS,
  AI_CANDIDATES,
  ...valueDefs('hda', {
    [AI_SETTINGS.minScore]: AI,
    [AI_SETTINGS.restrictedTopics]: `${AI}?tab=topics`,
    [AI_SETTINGS.monthlyBudgetUsd]: AI,
    [AI_SETTINGS.userDailyLimit]: AI,
    [AI_SETTINGS.orgDailyLimit]: AI,
    [AI_SETTINGS.cutoffShare]: AI,
    [AI_SETTINGS.models]: `${AI}?tab=models`,
    [AI_SETTINGS.triageFieldsOff]: AI,
    [AI_SETTINGS.freeShare]: `${AI}?tab=free`,
    [AI_SETTINGS.freeDailyLimit]: `${AI}?tab=free`,
    [CANDIDATE_SETTINGS.dailyLimit]: `${AI}?tab=candidates`,
    [CANDIDATE_SETTINGS.publishedSimilarity]: `${AI}?tab=candidates`,
    [CANDIDATE_SETTINGS.mergeSimilarity]: `${AI}?tab=candidates`,
    [AGENT_SETTINGS.spikeOrgCount]: `${AI}?tab=spikes`,
    [AGENT_SETTINGS.spikeWindowMinutes]: `${AI}?tab=spikes`,
    [AGENT_SETTINGS.teamChatId]: '/agent/settings/agents',
    [AI_KB_PUBLIC_BUDGET_SETTING]: `${AI}?tab=kbAnswer`,
    [AI_DAILY_LIMIT_SETTING]: '/agent/settings/knowledge',
  }),
];
