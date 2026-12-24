import 'server-only';
import { type SettingDef, type SwitchDef, valueDefs } from '@/modules/hdc/api';
import { KEEP_DAYS_SETTING, RECORDING_HOSTS_SETTING, RECORDING_SETTING, TRANSCRIPTION_SETTING, VOICE_AUTO_SETTING, WA_LIMIT_SETTING, WA_PRICES_SETTING } from '../pref';

// Настройки модуля hdh для реестра (решение 0658). Запись и расшифровку меняют на экране каналов: там спрашивают
// основание и отметку о голосовом предупреждении.

const CHANNELS = '/agent/settings/channels';
const base = { kind: 'switch', owner: 'hdh', group: 'calls', sensitive: true, fallback: false, edit: 'screen', screen: CHANNELS } as const;

export const CALL_RECORDING: SwitchDef = { ...base, key: 'callRecording', code: RECORDING_SETTING };
export const CALL_TRANSCRIPTION: SwitchDef = { ...base, key: 'callTranscription', code: TRANSCRIPTION_SETTING };
export const VOICE_AUTO: SwitchDef = { ...base, key: 'voiceAuto', code: VOICE_AUTO_SETTING, needs: 'callTranscription' };

export const HDH_SETTINGS: readonly SettingDef[] = [
  CALL_RECORDING,
  CALL_TRANSCRIPTION,
  VOICE_AUTO,
  ...valueDefs('hdh', { [KEEP_DAYS_SETTING]: CHANNELS, [RECORDING_HOSTS_SETTING]: CHANNELS, [WA_PRICES_SETTING]: CHANNELS, [WA_LIMIT_SETTING]: CHANNELS }),
];
