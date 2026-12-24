import { SEARCH_SETTING_CODES } from './search/config';
import { valueDefs } from './setting-registry';

// Настройки самого ядра для реестра (решение 0658).

const SEARCH = '/agent/settings/search';
export const HDC_SETTINGS = valueDefs('hdc', Object.fromEntries(Object.values(SEARCH_SETTING_CODES).map((code) => [code, SEARCH])));
