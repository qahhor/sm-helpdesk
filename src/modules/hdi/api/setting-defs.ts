import 'server-only';
import type { ModeDef, SettingDef } from '@/modules/hdc/api';
import { VOTE_MODE_DEFAULT, VOTE_MODE_SETTING, VOTE_MODES } from '../pref';

// Настройки модуля hdi для реестра (решение 0658). Своего экрана у способа подсчёта голосов не было, он меняется на "Функциях".

export const IDEA_VOTES: ModeDef = {
  kind: 'mode', key: 'ideaVotes', group: 'clients', code: VOTE_MODE_SETTING, owner: 'hdi', options: VOTE_MODES, fallback: VOTE_MODE_DEFAULT, sensitive: false, edit: 'here', screen: null,
};
export const HDI_SETTINGS: readonly SettingDef[] = [IDEA_VOTES];
