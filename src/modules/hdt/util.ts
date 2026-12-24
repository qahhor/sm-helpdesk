// Модуль hdt, слой util: чистые функции без обращения к базе (docs/naming.md, раздел 5).

import type { DetectedType } from '@/modules/hdc/api';
import { searchable } from '@/modules/hdc/pref';
import { mentionName, mentionWord, type MentionPick, TEAM_MENTIONS } from '@/lib/mentions';
import { HdtError } from './error';
import { ACCEPTED_TYPES, ALLOWED_FILES, ENCRYPTED_OFFICE_SIGNATURE, MAX_FILE_BYTES, MAX_VIDEO_BYTES, MIME_ALIASES, type RejectReason, type ScanStatus, TIMELINE_MAX } from './pref';

// Тема из описания нужна и форме в браузере (подстановка при вводе): общая функция лежит в src/lib/subject.ts.
export { titleFromDescription } from '@/lib/subject';

/** Номер для людей: SUP-1042 (FR-TK-05). Префикс задан в одном месте: src/lib/ticket-ref.ts. */
export { formatTicketRef as formatNumber } from '@/lib/ticket-ref';

const NUMBER_QUERY = /^\s*(sup-)?(\d{1,12})\s*$/i;

/** Номер из SUP-1042, sup-1042 или 1042. Иначе пусто. */
export function parseNumber(raw: string): number | null {
  const match = NUMBER_QUERY.exec(raw);
  return match ? Number(match[2]) : null;
}

/**
 * Строка поиска в списке обращений (вторая проверка M2). С приставкой SUP- ищется только номер. Одни цифры
 * ищутся и как номер, и в тексте как набраны ("007" остаётся "007", а не 7). Остальное ищется как текст.
 */
export function parseSearch(raw: string): { number?: number; text?: string; tooShort: boolean } {
  const match = NUMBER_QUERY.exec(raw);
  // Текст короче трёх знаков не ищется (аудит 23.11.2026, находка P9); номер ищется всегда.
  if (!match) return searchable(raw) ? { text: raw, tooShort: false } : { tooShort: raw.trim().length > 0 };
  const digits = match[2] as string;
  return match[1] || !searchable(digits) ? { number: Number(digits), tooShort: false } : { number: Number(digits), text: digits, tooShort: false };
}

/**
 * Тип файла по расширению, сверенный с заявленным браузером (FR-TK-13). null: расширение не из списка
 * или заявлен другой тип (например, text/html для .png). Регистр расширения не важен.
 */
export function fileTypeOf(fileName: string, declared: string): string | null {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  const mime = Object.hasOwn(ALLOWED_FILES, ext) ? ALLOWED_FILES[ext] : undefined;
  if (!mime) return null;
  const given = declared.split(';')[0]?.trim().toLowerCase() ?? '';
  if (given === '' || given === 'application/octet-stream' || given === mime || MIME_ALIASES[ext]?.includes(given)) return mime;
  return null;
}

/** Предел размера для типа: видео MP4 до 50 МБ, остальное до 25 МБ. */
export const maxBytesFor = (mime: string): number => (mime === 'video/mp4' ? MAX_VIDEO_BYTES : MAX_FILE_BYTES);

/** Ключи хранилища (раздел 11.11): до проверки файл лежит в карантине, после чистой проверки в папке организации. */
export const quarantineKey = (attachmentId: string): string => `quarantine/${attachmentId}`;
export const fileKey = (orgId: string, attachmentId: string): string => `files/${orgId}/${attachmentId}`;

/** Допустим ли настоящий тип файла для его заявленного типа (ACCEPTED_TYPES). */
export const typeMatches = (mime: string, detected: DetectedType): boolean => ACCEPTED_TYPES[mime]?.includes(detected) ?? false;

/**
 * Причина отказа по подписи (решение 0027, пункт 20). Эвристики ClamAV Heuristics.Encrypted.* и
 * Heuristics.Limits.Exceeded.* означают "проверить нельзя", а не "заражён". Остальные подписи: null.
 */
export function rejectReasonOf(signature: string | null): RejectReason | null {
  if (signature === null) return null;
  if (signature === ENCRYPTED_OFFICE_SIGNATURE || signature.startsWith('Heuristics.Encrypted.')) return 'encrypted';
  if (signature.startsWith('Heuristics.Limits.Exceeded.')) return 'limits';
  return null;
}

/**
 * Подпись состояния файла на странице клиента (ключ client.tickets.page.scan.*): у отказа причина, если её можно
 * назвать клиенту (решение 0027, пункт 20); файл, удалённый по сроку хранения, подписан так, а не "проверяется"
 * (проверка W7, R4). Чистый файл подписи не имеет: он показан ссылкой.
 */
export function clientScanLabel(file: { scanStatus: ScanStatus; rejectReason: RejectReason | null }): 'pending' | 'infected' | 'rejected' | 'expired' | RejectReason {
  if (file.scanStatus === 'rejected') return file.rejectReason ?? 'rejected';
  if (file.scanStatus === 'infected' || file.scanStatus === 'expired') return file.scanStatus;
  return 'pending';
}

/** Документ Office нового формата в контейнере OLE: так хранится документ с паролем. */
export const isEncryptedOffice = (mime: string, detected: DetectedType): boolean =>
  detected === 'ole' && mime.startsWith('application/vnd.openxmlformats-officedocument.');

/**
 * Кого упомянули во внутренней заметке (UX-A-05): "@" в начале слова и полное имя сотрудника, или одно имя,
 * если такое имя у сотрудников одно, или линия из TEAM_MENTIONS (все сотрудники роли, если роль в списке есть).
 * Регистр не важен, после имени не должно идти буквы. Порядок первого упоминания, без повторов.
 */
export function findMentions(body: string, people: readonly { userId: string; name: string; role?: string }[], picks: readonly MentionPick[] = []): string[] {
  const selected = new Map(picks.map((pick) => [pick.index, pick]));
  const byId = new Map(people.map((person) => [person.userId, mentionName(person.name)]));
  const names = new Map<string, string[]>();
  for (const person of people) {
    const full = mentionName(person.name).toLocaleLowerCase('ru');
    const first = full.split(' ')[0];
    if (!first) continue;
    // Неоднозначный вариант тоже участвует в поиске, иначе сработает более короткое имя.
    for (const name of new Set([full, first])) names.set(name, names.has(name) ? [] : [person.userId]);
  }
  for (const [name, role] of Object.entries(TEAM_MENTIONS)) {
    names.set(name, people.filter((person) => person.role === role).map((person) => person.userId));
  }
  const variants = [...names.keys()].sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  let index = 0;
  let verified = 0;
  for (const { index: at } of body.matchAll(/@/g)) {
    const pick = selected.get(index++);
    if (mentionWord.test(body[at - 1] ?? '')) continue;
    if (pick) {
      const name = byId.get(pick.userId);
      if (name && !name.includes('@') && name.length === pick.length && body.startsWith(name, at + 1) && !mentionWord.test(body[at + 1 + name.length] ?? '')) {
        verified++;
        found.add(pick.userId);
      }
      // При переименовании или уходе сотрудника нельзя перенаправить упоминание оставшемуся тёзке.
      continue;
    }
    const rest = body.slice(at + 1).toLocaleLowerCase('ru').replace(/^(\S+)\s+/, '$1 ');
    const hit = variants.find((name) => rest.startsWith(name) && !mentionWord.test(rest[name.length] ?? ''));
    if (hit) for (const userId of names.get(hit) ?? []) found.add(userId);
  }
  if (verified !== picks.length) throw new HdtError('invalid_input', { fields: ['mentionPicks'] });
  return [...found];
}

/** Срок "взять в работу" для второй линии, рабочих минут (FR-LINE-06): из настройки по приоритету, иначе срок первого ответа. */
export function pickupMinutes(priority: string, setting: unknown, firstResponseMinutes: number): number {
  if (setting && typeof setting === 'object' && !Array.isArray(setting)) {
    const value = (setting as Record<string, unknown>)[priority];
    if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100_000) return value;
  }
  return firstResponseMinutes;
}

/**
 * Что показать над историей обращения: ссылку "Показать раньше", текст о пределе или ничего. Окно истории не больше
 * TIMELINE_MAX записей: на пределе ссылка вела бы на ту же страницу (итоговая проверка волны 2, мелкое 6).
 */
export function earlierLink(shown: number, hasEarlier: boolean): 'link' | 'limit' | 'none' {
  if (!hasEarlier) return 'none';
  return shown >= TIMELINE_MAX ? 'limit' : 'link';
}
