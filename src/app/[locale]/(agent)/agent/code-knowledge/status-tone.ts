import type { CodeEntryStatus } from '@/modules/hda/api/constants';
import { AI_UNVERIFIED_TONE } from '@/ui/components/AiMark';
import type { StatusTone } from '@/ui/components/StatusLabel';

// Цвет метки статуса записи каталога ошибок и заметки о модуле (8.11: цвет не единственный носитель смысла, рядом текст).
// Черновик ждёт проверки человеком: тот же тон, что у пометки "AI, не проверено" в обращении (HDA1, находка Д4).
export const CODE_STATUS_TONE: Record<CodeEntryStatus, StatusTone> = { draft: AI_UNVERIFIED_TONE, approved: 'green', rejected: 'gray', removed: 'gray' };

// Пометка "новое" или "изменено с прошлого сканирования" одним синим тоном в списке и в карточке записи (HDA2, Д3;
// 0564, пункт 12): раньше в карточке она была оранжевой, как предупреждение.
export const CODE_CHANGE_TONE: StatusTone = 'blue';
