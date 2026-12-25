import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { helpSiteByIdTx, helpSitesTx } from '../core/help-sites';
import { spaceTextsTx } from '../core/spaces';
import type { Names } from '../core/spaces';

// Модуль hdk, слой api: отдельные справки для модуля каналов (EXT1-4d, решение 0347). Профиль чата сайта выбирает
// справку, поиск и ответ справки в этом чате идут только по её пространству. Справки читает система: список адресов и
// названий не содержит данных клиентов.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.help-sites', wide: 'portal' };

export type HelpSiteChoice = { siteId: string; code: string; names: Names };

/** Справки для выбора в профиле чата сайта: адрес и название пространства на языках. */
export async function helpSiteChoices(): Promise<HelpSiteChoice[]> {
  return withActor(SYSTEM, async (tx) => {
    const sites = await helpSitesTx(tx, { live: true });
    const texts = await spaceTextsTx(tx, sites.map((site) => site.spaceId));
    return sites.map((site) => ({ siteId: site.siteId, code: site.code, names: texts.get(site.spaceId)?.names ?? {} }));
  });
}

/** Адрес справки по идентификатору из профиля канала; справки нет: null. */
export async function helpSiteCodeById(siteId: string): Promise<string | null> {
  return withActor(SYSTEM, async (tx) => (await helpSiteByIdTx(tx, siteId))?.code ?? null);
}
