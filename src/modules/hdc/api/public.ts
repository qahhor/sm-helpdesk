import 'server-only';

// Модуль hdc, слой api для открытых страниц (public) (веха K0, задача 1; решение 0190): группе (public) из модулей
// доступны только файлы api/public. Здесь только то, что не обращается к базе: политика обработки данных из файлов
// content/legal/ (раздел 14.6 ТЗ).
export { getPolicy, getPolicyVersion, type Policy, type PolicyBlock } from '../legal';
