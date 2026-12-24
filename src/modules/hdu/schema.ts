import { sql } from 'drizzle-orm';
import { bigint, boolean, date, jsonb, pgTable, pgView, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';
import type { ClientRole, ContextKeyMode, MembershipSource, RecordState, ServerIssue, StaffRole } from './pref';

// Модуль hdu: идентичность. Таблицы, ограничения, триггеры и политики RLS создаёт миграция
// drizzle/0005_hdu_tables.sql. Здесь только описание колонок для запросов.
//
// Читать можно под ролью hub_app (withActor), менять только под ролью hub_auth (withIdentity).

const moment = (name: string) => timestamp(name, { withTimezone: true });

/** Явные адреса сервера входа, если у него нет документа discovery. */
export type OidcEndpoints = { authorization: string; token: string; userinfo: string; jwks: string };

/** Реестр серверов Smartup. Секрет клиента OAuth хранится зашифрованным и под ролью hub_app не читается. */
export const servers = pgTable('hdu_servers', {
  serverId: uuid('server_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  issuer: text('issuer').notNull(),
  oauthClientId: text('oauth_client_id').notNull(),
  oauthClientSecret: text('oauth_client_secret').notNull(),
  oidcEndpoints: jsonb('oidc_endpoints').$type<OidcEndpoints>(),
  roleMap: jsonb('role_map').$type<Record<string, ClientRole>>().notNull().default({}),
  isDefault: boolean('is_default').notNull().default(false),
  state: text('state').$type<RecordState>().notNull().default('active'),
  code: text('code').notNull(),
  ...stampColumns,
  // Виджет (миграция 0078, план M6, задача 1). Секрет токена контекста зашифрован и под ролью hub_app не читается.
  contextIssuer: text('context_issuer').notNull(),
  contextKeyMode: text('context_key_mode').$type<ContextKeyMode>(),
  contextJwksUrl: text('context_jwks_url'),
  contextSecret: text('context_secret'),
  // Значение по умолчанию задаёт база (миграция 0078): 128 случайных бит.
  embedKey: text('embed_key')
    .notNull()
    .default(sql`substr(encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 32)`),
  embedOrigins: text('embed_origins').array().notNull().default(sql`'{}'`),
  // Push в приложении Smartup (миграция 0360, план MOB1). Секрет зашифрован и под ролью hub_app не читается.
  pushUrl: text('push_url'),
  pushSecret: text('push_secret'),
});

/** Использованные токены контекста виджета (миграция 0078): повторный jti того же сервера отклоняется. Только система. */
export const contextTokenUses = pgTable(
  'hdu_context_token_uses',
  {
    serverId: uuid('server_id').notNull(),
    jti: text('jti').notNull(),
    expiresOn: moment('expires_on').notNull(),
    ...stampColumns,
  },
  (table) => [primaryKey({ name: 'hdu_context_token_uses_pk', columns: [table.serverId, table.jti] })],
);

/** Результат последней проверки связи с сервером (FR-ADM-01). Отдельно от реестра: проверка не меняет настройки входа. */
export const serverChecks = pgTable('hdu_server_checks', {
  serverId: uuid('server_id').primaryKey(),
  isOk: boolean('is_ok').notNull(),
  issues: text('issues').array().$type<ServerIssue[]>().notNull().default(sql`'{}'`),
  checkedOn: moment('checked_on').notNull().defaultNow(),
  ...stampColumns,
});

/** Организации клиентов: пара "сервер и идентификатор компании". */
export const organizations = pgTable('hdu_organizations', {
  orgId: uuid('org_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  // У служебной организации "Неопознанные" сервера нет (миграция 0035).
  serverId: uuid('server_id'),
  externalCompanyId: text('external_company_id'),
  name: text('name').notNull(),
  inn: text('inn'),
  category: text('category').$type<'A' | 'B' | 'C' | 'D'>(),
  isAiEnabled: boolean('is_ai_enabled').notNull().default(true),
  state: text('state').$type<RecordState>().notNull().default('active'),
  ...stampColumns,
  kind: text('kind').$type<'client' | 'service'>().notNull().default('client'),
  // Отметка согласия на AI-обработку (миграция 0124, план M9, решение 10). Клиенту не отдаётся.
  aiConsentOn: date('ai_consent_on', { mode: 'string' }),
  aiConsentRef: text('ai_consent_ref'),
  // Дата окончания договора (миграция 0132; ТЗ 14.6): от неё считается срок хранения обращений. Клиенту не отдаётся.
  contractEndsOn: date('contract_ends_on', { mode: 'string' }),
  // Чат с поддержкой включён организации (миграция 0300, решение 0304). По умолчанию выключен.
  isChatEnabled: boolean('is_chat_enabled').notNull().default(false),
  // Справка под клиента (миграция 0324, решение 0344): модули и версия Smartup организации.
  smartupModuleIds: uuid('smartup_module_ids').array().notNull().default(sql`'{}'`),
  smartupVersion: text('smartup_version'),
  // Опрос оценки разрешён организации (миграция 0605, решение 0658): организация только сужает настройку портала.
  isSurveyEnabled: boolean('is_survey_enabled').notNull().default(true),
});

/** Кто в какой организации состоит. */
export const memberships = pgTable(
  'hdu_memberships',
  {
    orgId: uuid('org_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text('role').$type<ClientRole>().notNull().default('client_user'),
    source: text('source').$type<MembershipSource>().notNull(),
    isRoleManual: boolean('is_role_manual').notNull().default(false),
    state: text('state').$type<RecordState>().notNull().default('active'),
    ...stampColumns,
  },
  (table) => [primaryKey({ name: 'hdu_memberships_pk', columns: [table.orgId, table.userId] })],
);

/** Сотрудники Smartup. */
export const staff = pgTable('hdu_staff', {
  userId: uuid('user_id').primaryKey(),
  role: text('role').$type<StaffRole>().notNull(),
  isLead: boolean('is_lead').notNull().default(false),
  state: text('state').$type<RecordState>().notNull().default('active'),
  ...stampColumns,
});

/** Приглашения: в организацию клиента (orgId задан) и сотрудников (orgId пуст). Токен хранится хешем. */
export const invitations = pgTable('hdu_invitations', {
  orgId: uuid('org_id'),
  invitationId: uuid('invitation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  email: text('email').notNull(),
  role: text('role').$type<ClientRole | StaffRole>().notNull(),
  name: text('name'),
  isLead: boolean('is_lead').notNull().default(false),
  tokenHash: text('token_hash').notNull(),
  invitedBy: uuid('invited_by'),
  expiresOn: moment('expires_on').notNull(),
  acceptedOn: moment('accepted_on'),
  revokedOn: moment('revoked_on'),
  ...stampColumns,
  /** Гость из письма: при принятии его обращения переходят принявшему (миграция 0035, решение 13 вехи M4). */
  guestUserId: uuid('guest_user_id'),
});

/** Одноразовые ссылки подтверждения адреса. */
export const emailTokens = pgTable('hdu_email_tokens', {
  tokenId: uuid('token_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: uuid('user_id').notNull(),
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresOn: moment('expires_on').notNull(),
  usedOn: moment('used_on'),
  ...stampColumns,
});

export type IdentityKind = 'telegram' | 'whatsapp' | 'phone' | 'webchat' | 'call' | 'test';
export type IdentityVerified = 'none' | 'phone_match' | 'linked';

/** Аккаунты пользователя в каналах связи (миграции 0006, 0260): привязка кодом, совпадение номера или гость из канала. */
export const contactIdentities = pgTable('hdu_contact_identities', {
  identityId: uuid('identity_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: uuid('user_id').notNull(),
  kind: text('kind').$type<IdentityKind>().notNull(),
  externalId: text('external_id').notNull(),
  displayName: text('display_name'),
  verified: text('verified').$type<IdentityVerified>().notNull(),
  verifiedOn: moment('verified_on').notNull(),
  isBlocked: boolean('is_blocked').notNull().default(false),
  ...stampColumns,
  /** Откуда идентификатор (миграция 0260, после служебных). */
  source: text('source').$type<'smartup' | 'messenger' | 'staff'>().notNull().default('messenger'),
});

/** Одноразовые коды привязки канала. Код хранится хешем. */
export const linkCodes = pgTable('hdu_link_codes', {
  linkCodeId: uuid('link_code_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: uuid('user_id').notNull(),
  kind: text('kind').$type<'telegram' | 'whatsapp'>().notNull(),
  codeHash: text('code_hash').notNull(),
  expiresOn: moment('expires_on').notNull(),
  usedOn: moment('used_on'),
  ...stampColumns,
});

/** Одноразовые ссылки запасного входа из канала связи. Токен хранится хешем. */
export const loginCodes = pgTable('hdu_login_codes', {
  loginCodeId: uuid('login_code_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: uuid('user_id').notNull(),
  channel: text('channel').$type<'telegram'>().notNull(),
  codeHash: text('code_hash').notNull(),
  expiresOn: moment('expires_on').notNull(),
  usedOn: moment('used_on'),
  ...stampColumns,
});

/**
 * Профили для показа рядом с записями: идентификатор, имя, признак сотрудника.
 * Представление само ограничивает строки по актору (миграция 0005).
 */
export const userProfiles = pgView('hdu_user_profiles', {
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  isStaff: boolean('is_staff').notNull(),
}).existing();

export type Server = typeof servers.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type StaffRow = typeof staff.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;

/** Гость стал пользователем (решение 13 вехи M4): обращения гостя переходят пользователю задачей раз в минуту. */
export const guestMerges = pgTable('hdu_guest_merges', {
  mergeId: uuid('merge_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  guestUserId: uuid('guest_user_id').notNull(),
  userId: uuid('user_id').notNull(),
  appliedOn: moment('applied_on'),
  ...stampColumns,
});

/** Домены почты организаций (FR-EM-06). */
export const orgEmailDomains = pgTable(
  'hdu_org_email_domains',
  {
    orgId: uuid('org_id').notNull(),
    domain: text('domain').notNull(),
    addedBy: uuid('added_by').notNull(),
    ...stampColumns,
  },
  (table) => [primaryKey({ name: 'hdu_org_email_domains_pk', columns: [table.orgId, table.domain] })],
);

/** Лицензия или услуга установки из биллинга Smartup, без цены (план INT1, решение 0433). */
export type BillingLicence = { name: string; kind: string | null; quantity: number | null; state: string | null };

/**
 * Снимок установки клиента из биллинга Smartup (миграция 0380; план INT1, шаг INT1-2, решение 0433). Таблица
 * предметной области, а не идентичности: читается и пишется под ролью hub_app (withActor). Денег нет. Клиент и
 * AI-сотрудник не видят ни одной строки.
 */
export const orgBilling = pgTable('hdu_org_billing', {
  orgId: uuid('org_id').primaryKey(),
  instanceId: bigint('instance_id', { mode: 'number' }).notNull(),
  linkedBy: uuid('linked_by').notNull(),
  instanceName: text('instance_name'),
  instanceCode: text('instance_code'),
  instanceUrl: text('instance_url'),
  stateCode: text('state_code'),
  stateName: text('state_name'),
  categoryName: text('category_name'),
  versionName: text('version_name'),
  licenceEndOn: date('licence_end_on', { mode: 'string' }),
  serverOnline: boolean('server_online'),
  clientPersonId: bigint('client_person_id', { mode: 'number' }),
  tin: text('tin'),
  salesManager: text('sales_manager'),
  onboardingManager: text('onboarding_manager'),
  responsibleManager: text('responsible_manager'),
  activityTypes: text('activity_types'),
  licences: jsonb('licences').$type<BillingLicence[]>().notNull().default([]),
  syncedOn: moment('synced_on'),
  syncError: text('sync_error'),
  ...stampColumns,
});

// Сотрудники портала в HRM Verifix (план INT1, шаг INT1-6, решение 0436; миграция 0381). Причины отсутствия нет.
export const staffHrm = pgTable('hdu_staff_hrm', {
  userId: uuid('user_id').primaryKey(),
  employeeId: bigint('employee_id', { mode: 'number' }).notNull(),
  linkedBy: uuid('linked_by').notNull(),
  createdBy: text('created_by'),
  createdOn: moment('created_on').notNull().defaultNow(),
  modifiedBy: text('modified_by'),
  modifiedOn: moment('modified_on').notNull().defaultNow(),
});

// "Не назначать мне до" (HDW1, часть Ж; решение 0580; миграция 0535): последний день, когда правила не назначают
// сотруднику обращения. Ставит сам сотрудник или администратор. Причины отсутствия нет.
export const staffAway = pgTable('hdu_staff_away', {
  userId: uuid('user_id').primaryKey(),
  awayUntil: date('away_until', { mode: 'string' }).notNull(),
  ...stampColumns,
});

export const staffWorkdays = pgTable(
  'hdu_staff_workdays',
  {
    userId: uuid('user_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    atWork: boolean('at_work').notNull(),
    plannedMinutes: smallint('planned_minutes'),
    syncedOn: moment('synced_on').notNull().defaultNow(),
    createdBy: text('created_by'),
    createdOn: moment('created_on').notNull().defaultNow(),
    modifiedBy: text('modified_by'),
    modifiedOn: moment('modified_on').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.day] })],
);
