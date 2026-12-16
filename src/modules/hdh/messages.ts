import type { Locale } from '@/i18n/locales';
import en from '../../../messages/en.json';
import ru from '../../../messages/ru.json';
import uz from '../../../messages/uz.json';

// Модуль hdh: строки для текстов, которые пишет сервер (бот, резюме разговора, итоги звонков), из messages/*.json
// (HDH1, К6; решение 0600). Раньше каждый файл собирал свою карту трёх языков; новая локаль добавляется здесь.

const MESSAGES = { ru, uz, en } as const;

/** Строки messages на языке получателя для createTranslator. */
export const channelMessages = (locale: Locale): typeof ru => MESSAGES[locale];
