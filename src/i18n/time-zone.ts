import { TIME_ZONE, TIME_ZONE_COOKIE } from './locales';

// Часовой пояс клиента (веха CA, поток В; FR-I18N-08, решения 0160 п. 4, 0310 ответ 2, 0313). Модуль чистый: его
// берут сервер (src/i18n/dates.ts, чтение куки), компонент оболочки кабинета (запись куки) и виджет (пояс устройства).
// Пояс действует только в кабинете клиента и виджете; сроки обращений идут по поясу календаря поддержки (FR-SLA-08).

/** Самое длинное имя пояса базы IANA короче 40 знаков; запас до 64. */
const MAX_LENGTH = 64;
/** Имя пояса: Area/Location, Etc/GMT-5, UTC. Смещения вида +05:00 и любые знаки разметки не проходят. */
const SHAPE = /^[A-Za-z][A-Za-z0-9_]*(?:\/[A-Za-z0-9_+-]+)*$/;
const YEAR_SEC = 365 * 24 * 60 * 60;

/**
 * Пояс из строки куки или устройства: имя должно иметь вид имени пояса и быть известно Intl (база поясов среды).
 * Возвращается имя в записи Intl, а не исходная строка: в разметку строка из браузера не попадает. Иначе Ташкент.
 */
export function clientTimeZone(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_LENGTH || !SHAPE.test(raw)) return TIME_ZONE;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return TIME_ZONE;
  }
}

/** Кука пояса: на https с приставкой __Host- (только этот хост, Secure, Path=/), на http без неё, как кука языка. */
export const timeZoneCookieName = (https: boolean): string => (https ? `__Host-${TIME_ZONE_COOKIE}` : TIME_ZONE_COOKIE);

/** Строка document.cookie: год, весь сайт, Lax. Не httpOnly: её пишет браузер. */
export const timeZoneCookieLine = (zone: string, https: boolean): string =>
  `${timeZoneCookieName(https)}=${zone}; path=/; max-age=${YEAR_SEC}; samesite=lax${https ? '; secure' : ''}`;

let deviceZones: Set<string> | undefined;

/** Пояс устройства или null, если браузер его не назвал или назвал неизвестным именем. Только в браузере. */
export function deviceTimeZone(): string | null {
  // Первый DateTimeFormat при холодной загрузке блокирует ввод на телефоне.
  // Берём системное имя без форматирования. Полученную с клиента куку сервер
  // независимо проверяет через clientTimeZone, как и прежде.
  if (typeof Temporal !== 'undefined' && typeof Temporal.Now?.timeZoneId === 'function') {
    const id = Temporal.Now.timeZoneId();
    if (id === 'UTC' || (typeof Intl.supportedValuesOf === 'function' && (deviceZones ??= new Set(Intl.supportedValuesOf('timeZone'))).has(id))) {
      return id;
    }
    // В список основных имён не входят некоторые псевдонимы и Etc/GMT.
    const zone = clientTimeZone(id);
    return zone === TIME_ZONE && id !== TIME_ZONE ? null : zone;
  }
  const raw = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = clientTimeZone(raw);
  return zone === TIME_ZONE && raw !== TIME_ZONE ? null : zone;
}
