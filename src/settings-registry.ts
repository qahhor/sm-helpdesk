import 'server-only';
import { HDA_SETTINGS } from '@/modules/hda/api/setting-defs';
import { type FunctionDef, HDC_SETTINGS, type SettingDef, type SwitchDef, valueDefs } from '@/modules/hdc/api';
import { HDH_SETTINGS } from '@/modules/hdh/api/setting-defs';
import { HDI_SETTINGS } from '@/modules/hdi/api/setting-defs';
import { HDN_SETTINGS } from '@/modules/hdn/api/setting-defs';
import { HDT_SETTINGS } from '@/modules/hdt/api/setting-defs';
import { HDU_SETTINGS } from '@/modules/hdu/api/setting-defs';

// Реестр настроек портала (план HDC2, 1.1; решение 0658): сводит описания модулей, как src/wiring.ts сводит их связи.
// Новая настройка описывается в своём модуле; тест tests/unit/settings-registry.test.ts находит код без описания.

// Настройки базы знаний описаны здесь, пока модуль hdk занят работой HDK3; тест сверяет коды с его константами.
const KNOWLEDGE = '/agent/settings/knowledge';
const kb = { kind: 'switch', owner: 'hdk', group: 'ai', fallback: false, edit: 'here' } as const;
const HDK_SETTINGS: readonly SettingDef[] = [
  { ...kb, key: 'kbAnswer', code: 'kb.answer_enabled', sensitive: true, screen: '/agent/settings/ai?tab=kbAnswer' } satisfies SwitchDef,
  { ...kb, key: 'kbClarify', code: 'kb.answer_clarify_enabled', sensitive: false, needs: 'kbAnswer', screen: '/agent/settings/ai?tab=kbAnswer' } satisfies SwitchDef,
  { ...kb, key: 'kbAuthoring', code: 'kb.ai_authoring_enabled', sensitive: true, screen: KNOWLEDGE } satisfies SwitchDef,
  ...valueDefs('hdk', { 'kb.allowed_domains': KNOWLEDGE, 'kb.current_product_version': KNOWLEDGE, 'kb.popular_queries': KNOWLEDGE }),
];

export const SETTINGS: readonly SettingDef[] = [...HDC_SETTINGS, ...HDU_SETTINGS, ...HDN_SETTINGS, ...HDT_SETTINGS, ...HDK_SETTINGS, ...HDI_SETTINGS, ...HDA_SETTINGS, ...HDH_SETTINGS];

/** Порядок групп на экране "Функции". */
export const FUNCTION_GROUPS: readonly string[] = ['team', 'clients', 'ai', 'calls', 'contacts', 'retention'];

export const FUNCTIONS: readonly FunctionDef[] = SETTINGS.filter((def): def is FunctionDef => def.kind !== 'value');
