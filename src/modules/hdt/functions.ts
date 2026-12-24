import 'server-only';
import type { SwitchDef } from '@/modules/hdc/api';
import { NPS_SURVEY_SETTING, RETENTION_ENABLED_SETTING, RETENTION_TICKETS_SETTING } from './pref';

// Функции модуля hdt, которые включаются и выключаются (план HDC2, 1.1; решение 0658). Читают их readFunction и экран
// "Функции". Сроки хранения и обзвон меняются только командой консоли (ответ владельца на вопрос 7 плана HDC2): ошибка
// стоит удалённых данных или звонков клиентам.

const off = { kind: 'switch', owner: 'hdt', fallback: false } as const;

export const NPS_SURVEY: SwitchDef = { ...off, key: 'npsSurvey', group: 'clients', code: NPS_SURVEY_SETTING, sensitive: false, edit: 'here', screen: '/agent/metrics/nps' };

const retention = { ...off, group: 'retention', sensitive: true, edit: 'console', screen: null } as const;
export const RETENTION_ATTACHMENTS: SwitchDef = { ...retention, key: 'retentionAttachments', code: RETENTION_ENABLED_SETTING };
export const RETENTION_TICKETS: SwitchDef = { ...retention, key: 'retentionTickets', code: RETENTION_TICKETS_SETTING };

const cc1 = { ...off, group: 'contacts', sensitive: true, edit: 'console', screen: null } as const;
export const CC1_FUNCTIONS: readonly SwitchDef[] = [
  { ...cc1, key: 'contacts', code: 'cc1.enabled' },
  { ...cc1, key: 'contactsOperators', code: 'cc1.operators', needs: 'contacts' },
  { ...cc1, key: 'contactsCampaigns', code: 'cc1.campaigns', fallback: true, needs: 'contacts' },
  { ...cc1, key: 'contactsDial', code: 'cc1.dial', needs: 'contacts' },
  { ...cc1, key: 'contactsAnalysis', code: 'cc1.analysis', needs: 'contacts' },
  { ...cc1, key: 'contactsTranscription', code: 'cc1.transcription', needs: 'contacts' },
];
