import { createHmac } from 'node:crypto';
import type { Actor, AgentActor, SystemActor } from '@/db/with-actor';
import { ticketOrgVisibility } from './collections';
import type { EmbeddedParams, ScopedKey, SearchCollection, SearchPurpose } from './types';

// Ключ с областью Typesense (план W6, решение 2; документация 30.2, api/api-keys, раздел Generate Scoped Search Key):
// base64(base64(HMAC-SHA256(ключ поиска, параметры)) + первые 4 знака ключа + параметры). Считается в портале без
// запроса к Typesense на каждый поиск. Вложенные параметры Typesense применяет сам, запрос их не переопределяет:
// фильтр организации и аудитории, только поле id, без отрывков, без кеша выдачи, фильтр и для закреплённых правилом
// курирования документов (filter_curated_hits), срок 60 секунд. Организация берётся только из актора.

/** Срок ключа с областью, секунд. */
export const SCOPED_KEY_TTL_SEC = 60;

/** Статусы идей, которых нет на доске (решение 2 вехи M7): ключ отсекает их, даже если документ ещё не снят. */
export const HIDDEN_IDEA_STATUSES = ['pending_review', 'declined', 'merged'] as const;

/** Родительские ключи поиска: только documents:search. Клиентский не видит переписку и справочники (решение 0070). */
export type ParentSearchKeys = { client: string; staff: string };

/**
 * Кому выдаётся ключ: посетитель, клиент и сотрудник. Посетителю только для поиска по справке (цель kb, веха K4).
 * Имя типа актора посетителя здесь не пишется: его строит только src/modules/hdk/api/public.ts (правило public-actor).
 */
export type SearchActor = Exclude<Actor, SystemActor | AgentActor>;

/** Что ещё знает вызывающий об акторе: пространства знаний сотрудника с уровнем не ниже 1 (решение 12 плана K0). */
export type ScopeOptions = { spaceIds?: readonly string[] };
type KeyOptions = ScopeOptions & { extendedIndex?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Пространства, которого нет: фильтр по нему не находит ничего. Пустой список в условии Typesense не разбирает. */
const NO_SPACE = '00000000-0000-0000-0000-000000000000';

const COLLECTIONS: Record<SearchPurpose, readonly SearchCollection[]> = {
  tickets: ['tickets'],
  solutions: ['solutions'],
  kb: ['solutions'],
  ideas: ['ideas'],
  directory: ['orgs', 'people'],
};

/** Ключ, который нельзя подделать литералом: признак ставит только этот модуль. */
const issued = new WeakSet<object>();

/** Ключ с областью по документации: вложенные параметры подписываются родительским ключом поиска. */
export function generateScopedKey(parentKey: string, params: Record<string, unknown>): string {
  const json = JSON.stringify(params);
  const hmac = createHmac('sha256', parentKey).update(json).digest('base64');
  return Buffer.from(`${hmac}${parentKey.slice(0, 4)}${json}`).toString('base64');
}

/**
 * Фильтр пространств сотрудника (веха K4, решение 4): документы статей только из пространств, где его уровень не ниже
 * 1, как политика hdk_search_documents_staff_select. Список пуст или не задан: фильтр, который не находит ничего.
 */
function spaceFilter(spaceIds: readonly string[] | undefined): string {
  const ids = spaceIds ?? [];
  for (const id of ids) if (!UUID.test(id)) throw new Error('Поиск: пространство не похоже на идентификатор');
  return `space_id:=[${ids.length > 0 ? ids.join(',') : NO_SPACE}]`;
}

function filterFor(actor: SearchActor, purpose: SearchPurpose, opts: KeyOptions): string | undefined {
  switch (purpose) {
    case 'tickets': {
      // Как политика hdt_tickets_client_select: обращения организации, личные только свои, администратору клиента все.
      if (actor.type !== 'client') return undefined;
      const org = `org_id:=${actor.orgId}`;
      if (actor.orgRole === 'client_admin') return org;
      const shared = opts.extendedIndex ? `org_visibility:=${ticketOrgVisibility(actor.orgId)}` : 'visibility:=org';
      return `${org} && (${shared} || author_id:=${actor.userId})`;
    }
    case 'solutions':
      // Клиенту публичное и для клиентов (веха K0, решение 0190), как политика hdk_published_client_select.
      if (actor.type === 'client') return 'audience:=[public,clients]';
      // Сотруднику подсказки ещё и пространства, если вызывающий их передал (веха K4): уровень 0 не получает документов.
      return opts.spaceIds ? `audience:=[clients,internal] && ${spaceFilter(opts.spaceIds)}` : 'audience:=[clients,internal]';
    case 'kb':
      // Поиск по справке (веха K4, решения 4 и 5; решение владельца 0229, п. 2): посетителю только статьи для всех,
      // клиенту ещё и для клиентов, сотруднику любая аудитория, но только его пространства.
      if (actor.type === 'public') return 'audience:=public';
      if (actor.type === 'client') return 'audience:=[public,clients]';
      return spaceFilter(opts.spaceIds);
    case 'ideas':
      return `status:!=[${HIDDEN_IDEA_STATUSES.join(',')}]`;
    case 'directory':
      return undefined;
  }
}

/**
 * Ключ для поиска от имени актора. Клиент получает только обращения своей организации, решения и идеи; сотрудник ещё
 * переписку (коллекция ticket_texts) и справочники; посетитель только статьи для всех в поиске по справке, от
 * родительского ключа клиента. AI-сотрудник и система ключа не получают: их поиск идёт в базе.
 */
export function scopeFor(actor: SearchActor, purpose: SearchPurpose, keys: ParentSearchKeys, now: Date = new Date(), opts: KeyOptions = {}): ScopedKey {
  if (actor.type !== 'client' && actor.type !== 'staff' && actor.type !== 'public') throw new Error('Поиск: ключ с областью выдаётся только посетителю, клиенту и сотруднику');
  if (actor.type === 'public' && purpose !== 'kb') throw new Error('Поиск: посетителю доступен только поиск по справке');
  if (actor.type === 'client' && purpose === 'directory') throw new Error('Поиск: справочники организаций и людей клиенту недоступны');
  const parent = actor.type === 'staff' ? keys.staff : keys.client;
  if (!parent) throw new Error('Поиск: нет ключа поиска');
  if (actor.type === 'client' && !(/^[0-9a-f-]{36}$/i.test(actor.orgId) && /^[0-9a-f-]{36}$/i.test(actor.userId))) throw new Error('Поиск: организация или пользователь актора не похожи на идентификатор');
  const filter = filterFor(actor, purpose, opts);
  const embedded: EmbeddedParams = {
    ...(filter ? { filter_by: filter } : {}),
    include_fields: 'id',
    highlight_fields: 'none',
    use_cache: false,
    filter_curated_hits: true,
    expires_at: Math.floor(now.getTime() / 1000) + SCOPED_KEY_TTL_SEC,
  };
  const collections = purpose === 'tickets' && actor.type === 'staff' ? (['tickets', 'ticket_texts'] as const) : COLLECTIONS[purpose];
  // При открытом выключателе проверяем область, но ключ в сеть не отправляем.
  // Параметры и срок фиксируем сейчас, подпись нужна лишь при первом чтении ключа.
  Object.freeze(embedded);
  let value: string | undefined;
  const key = {
    get value() { return value ??= generateScopedKey(parent, embedded); },
    purpose, collections, embedded,
  } as unknown as ScopedKey;
  issued.add(key);
  return Object.freeze(key);
}

/** Ключ выдан scopeFor. Объект с теми же полями, собранный вручную, ключом не считается. */
export function isScopedKey(value: unknown): value is ScopedKey {
  return typeof value === 'object' && value !== null && issued.has(value);
}
