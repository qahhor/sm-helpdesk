import 'server-only';
import type { RateRule } from '@/modules/hdc/pref';

// Пределы частоты модуля людей и организаций (ТЗ 14.5; решения 0014 и 0672).
export const RATE_RULES = {
  /** Запрос ссылки для входа: 5 в час на адрес. */
  loginLinkPerAddress: { limit: 5, windowSec: 3600 },
  /** Запрос ссылки для входа: 200 в час на IP. Офис и мобильный оператор дают одному IP десятки клиентов; защиту адреса
   *  держит предел на адрес (план HDU1, Г2; решение владельца 14.12.2026). */
  loginLinkPerIp: { limit: 200, windowSec: 3600 },
  /** Попытка входа сотрудника: 10 в 15 минут на учётную запись, затем блокировка на 15 минут. */
  staffLoginPerAccount: { limit: 10, windowSec: 900 },
  /**
   * Попытка входа сотрудника: 100 в 15 минут с одного адреса по любым учётным записям (подбор паролей по многим
   * адресам). С запасом на смену, которая входит утром из офиса с одним внешним адресом; главная защита: Turnstile
   * и 10 попыток на учётную запись.
   */
  staffLoginPerIp: { limit: 100, windowSec: 900 },
  /** Одноразовые ссылки и токены (вход по ссылке, вход из бота, приглашения, подтверждение адреса): 30 в 10 минут с адреса. */
  tokenRedeemPerIp: { limit: 30, windowSec: 600 },
  /** Коды при подключении второго фактора: библиотека на этом пути попытки не считает (проверка main, S1). */
  staffEnrollCodePerUser: { limit: 10, windowSec: 900 },
  /** Принятый код второго фактора: один раз за 120 секунд, дольше его срока с соседними шагами (проверка main, S11). */
  staffTotpCodeOnce: { limit: 1, windowSec: 120 },
  /** Запись о блокировке входа сотрудника в журнал: раз за окно блокировки (итоговая проверка доработки). */
  staffFailureAuditOnce: { limit: 1, windowSec: 900 },
  // Смена пароля сотрудником (план подготовки M9, задача 1): 5 попыток за 15 минут, проверка текущего пароля не
  // становится обходом предела попыток входа.
  staffPasswordChange: { limit: 5, windowSec: 900 },
  /** Поиск сервера Smartup по адресу на странице входа. */
  serverLookupPerIp: { limit: 20, windowSec: 3600 },
  /** Запрос подтверждения email. */
  emailConfirmPerUser: { limit: 5, windowSec: 3600 },
  /** Приглашения в одну организацию. */
  invitationsPerOrg: { limit: 20, windowSec: 3600 },
  /** Ссылки привязки Telegram на пользователя (решение 0018). */
  telegramLinkPerUser: { limit: 5, windowSec: 3600 },
  /** Коды привязки WhatsApp: 5 в час на пользователя, как у Telegram (веха C5). */
  whatsappLinkPerUser: { limit: 5, windowSec: 3600 },
  /** Ссылки входа из бота на аккаунт Telegram (раздел 14.5 ТЗ). */
  loginLinkPerTelegram: { limit: 5, windowSec: 3600 },
  /** Начало входа через Smartup: каждое начало оставляет в базе одноразовое значение состояния. Предел на адрес
   * (IPv6 по сети /64) с запасом на офис клиента за одним адресом в утренний час (проверка main, S6). */
  ssoStartPerIp: { limit: 300, windowSec: 600 },
  /** Возврат с сервера Smartup на единственный открытый адрес библиотеки входа. */
  ssoCallbackPerIp: { limit: 120, windowSec: 60 },
  /** Поиск установки и обновление снимка биллинга Smartup (план INT1, решение 0433): каждый вызов идёт в Smartup. */
  billingLookupPerUser: { limit: 60, windowSec: 600 },
  /** Обмен токена контекста на токен виджета (план M6, решение 14): 30 в минуту на пользователя (раздел 14.5). */
  embedSessionPerUser: { limit: 30, windowSec: 60 },
  /** Тот же обмен: 120 в минуту с адреса до проверки подписи. */
  embedSessionPerIp: { limit: 120, windowSec: 60 },
  /** Неудачные обмены: после 20 за 10 минут с адреса обмен закрыт до конца окна. */
  embedSessionFailuresPerIp: { limit: 20, windowSec: 600 },
} as const satisfies Record<string, RateRule>;
