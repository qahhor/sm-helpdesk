import 'server-only';
import { valueDefs } from '@/modules/hdc/api';
import { ADMIN_WATCH_EMAILS_SETTING, INBOUND_TESTS_SETTING, ONCALL_EMAILS_SETTING, SUPPORT_ADDRESSES_SETTING } from '../core/mail-settings';
import { ONCALL_BOT_SETTING, ONCALL_CHAT_SETTING } from '../core/oncall';

// Настройки модуля hdn для реестра (решение 0658).

const MAIL = '/agent/settings/mail';
export const HDN_SETTINGS = valueDefs('hdn', {
  [SUPPORT_ADDRESSES_SETTING]: MAIL,
  [INBOUND_TESTS_SETTING]: MAIL,
  [ONCALL_EMAILS_SETTING]: `${MAIL}?tab=oncall`,
  [ONCALL_CHAT_SETTING]: `${MAIL}?tab=oncall`,
  [ONCALL_BOT_SETTING]: `${MAIL}?tab=oncall`,
  [ADMIN_WATCH_EMAILS_SETTING]: `${MAIL}?tab=oncall`,
});
