import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, enqueue, rateKey, type StaffContext } from '@/modules/hdc/api';
import { isAllowedDomain } from '../checks';
import { articleByNumberTx, versionByIdTx } from '../core/editor';
import { requireLevel } from '../core/levels';
import {
  type BrokenLinkRow,
  brokenLinksTx,
  copyAudiencesTx,
  internalLinkOk,
  type LinkCheckRow,
  type LinkResult,
  linkRowsTx,
  markSweptTx,
  nightlyVersionsTx,
  portalHosts,
  priorResultsTx,
  saveLinkResultsTx,
  versionForCheckTx,
} from '../core/link-checks';
import { spaceByCodeTx } from '../core/spaces';
import { safeParseSolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { extractLinks } from '../link-extract';
import { getLinkProbe } from '../links';
import { ARTICLE_NUMBER_MAX, KB_LEVELS, SPACE_CODE_PATTERN } from '../pref';
import { readAllowedDomains } from './publish';
import { jobInputOrNull } from './job-input';

// Модуль hdk, слой api: проверка ссылок статей (веха K5, задача 12; UX-W-19, UX-W-07, K-T6; решение 18 плана K5, ответ
// владельца 0245, решение 0243). Автор (уровень 2) нажимает "Проверить ссылки": задача kb.links проверяет версию в фоне.
// Ночью тот же разбор идёт по опубликованным копиям, дольше всего не проверенным первыми.
//   - Внутренняя ссылка (статья портала) сверяется по базе: статья действует и её копия видна читателям этой статьи.
//   - Внешняя запрашивается, только если её домен в kb.allowed_domains: иначе skipped, запроса нет (такую ссылку и так
//     не пропустит публикация). Запрос делает проба: заглушка или настоящий HEAD через src/security/outbound.ts
//     (KB_LINK_CHECK=external).
//   - 404 и 410 сразу broken, нет ответа дважды подряд broken, переадресация не выполняется (redirect с узлом).
//   - Не больше 50 ссылок на версию и 500 за ночь.
// Итог это запись системы: журналом аудита не дублируется. Предупреждение в готовности публикацию не закрывает.

/** Ссылок на версию за одну проверку (решение 18 плана K5). */
export const LINKS_PER_VERSION_MAX = 50;
/** Ссылок за ночной обход (решение 18 плана K5). */
export const LINKS_PER_NIGHT_MAX = 500;
/** Копий за ночной обход: копии без ссылок тоже просматриваются, но не бесконечно. */
const VERSIONS_PER_NIGHT_MAX = 2000;
/** Общий срок ночного обхода: меньше срока очереди kb.links (30 минут), необойдённое ждёт следующей ночи (HDK1 М8). */
const NIGHT_DEADLINE_MS = 25 * 60_000;
/** Неудач подряд до broken. */
const FAILS_TO_BROKEN = 2;
/** Нерабочих ссылок в списке. */
export const BROKEN_LINKS_LIST_MAX = 200;
/**
 * Длина адреса в строке итога, в байтах UTF-8 (решение 0244, B-I4): не больше предела колонки (2048 знаков) и с запасом
 * под предел строки индекса hdk_link_checks_u1. Длиннее: адрес пишется усечённым, внешний не запрашивается (skipped).
 */
const URL_BYTES_MAX = 2048;
/** Узел переадресации длиннее имени DNS не пишется (ограничение hdk_link_checks_c7). */
const HOST_MAX = 253;
/** "Проверить ссылки" у сотрудника: не чаще 20 раз в час (решение 0244, B-M6): очередь kb.links одна на всех. */
const LINK_CHECK_HOURLY_RULE = { limit: 20, windowSec: 3600 } as const;
/** Версии, у которых проверять ссылки незачем: прежняя и отклонённая (решение 0244, B-M6). */
const CLOSED_VERSION_STATES: ReadonlySet<string> = new Set(['superseded', 'rejected']);

/** Адрес для строки итога: целиком, если влезает в URL_BYTES_MAX, иначе усечённый по знакам с многоточием. */
function storedUrl(href: string): { url: string; cut: boolean } {
  const encoder = new TextEncoder();
  if (encoder.encode(href).length <= URL_BYTES_MAX) return { url: href, cut: false };
  let bytes = 3;
  let out = '';
  for (const char of href) {
    bytes += encoder.encode(char).length;
    if (bytes > URL_BYTES_MAX) break;
    out += char;
  }
  return { url: `${out}...`, cut: true };
}

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const versionInput = z.strictObject({ number, locale: z.enum(LOCALES), versionId: z.uuid() });
const jobInput = z.strictObject({ versionId: z.uuid() });

/** "Проверить ссылки" у версии: автор (уровень 2) в пространстве статьи. Задача kb.links одна на версию. */
export async function requestLinkCheck(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = versionInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  const versionId = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.author);
    const version = await versionByIdTx(tx, article.articleId, data.locale, data.versionId);
    if (!version || CLOSED_VERSION_STATES.has(version.state)) throw new HdkError('not_found');
    return version.versionId;
  });
  if (!(await consumeRateLimit(rateKey('kb-links:user', ctx.actor.userId), LINK_CHECK_HOURLY_RULE)).allowed) throw new HdkError('rate_limited');
  await enqueue('kb.links', { versionId });
}

export type LinkJobResult = { checked: number; broken: number };

/** Итог одной ссылки с учётом прежнего: неудачи подряд считаются, вторая подряд даёт broken. */
function withPrior(result: Omit<LinkResult, 'failCount'>, prior: LinkCheckRow | undefined): LinkResult {
  const failed = result.state === 'broken' || result.state === 'unreachable';
  const failCount = failed ? Math.min(100, (prior?.failCount ?? 0) + 1) : 0;
  const state = result.state === 'unreachable' && failCount >= FAILS_TO_BROKEN ? 'broken' : result.state;
  return { ...result, state, failCount };
}

/**
 * Проверка одной версии от имени системы: не больше max ссылок (по порядку появления). Версии нет или документ не
 * проходит схему: ничего не проверяется.
 */
async function checkVersion(system: SystemActor, versionId: string, max: number, allowedDomains: readonly string[], signal: AbortSignal = new AbortController().signal): Promise<LinkJobResult> {
  const loaded = await withActor(system, async (tx) => {
    const version = await versionForCheckTx(tx, versionId);
    if (!version) return null;
    const doc = safeParseSolutionDoc(version.doc);
    if (!doc.success) return null;
    const links = extractLinks(doc.data, { portalHosts: portalHosts() }).slice(0, Math.max(0, max));
    const numbers = links.flatMap((link) => (link.kind === 'internal' && link.articleNumber !== null ? [link.articleNumber] : []));
    return { version, links, copies: await copyAudiencesTx(tx, numbers), prior: await priorResultsTx(tx, versionId) };
  });
  if (!loaded) return { checked: 0, broken: 0 };
  const { version, links, copies, prior } = loaded;
  const probe = getLinkProbe();
  const results: LinkResult[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    const stored = storedUrl(link.href);
    const key = `${link.blockId}\n${stored.url}`;
    // Два длинных адреса блока с общим началом после усечения дают одну строку.
    if (seen.has(key)) continue;
    seen.add(key);
    const before = prior.get(key);
    const base = { blockId: link.blockId, url: stored.url, kind: link.kind };
    if (link.kind === 'internal') {
      results.push(withPrior({ ...base, state: internalLinkOk(link, version.audience, copies) ? 'ok' : 'broken', httpStatus: null, locationHost: null }, before));
      continue;
    }
    let url: URL | null = null;
    try {
      url = new URL(link.href);
    } catch {
      url = null;
    }
    // Домен вне списка не запрашивается вовсе (ответ владельца 0245); слишком длинный адрес и порт не по умолчанию тоже
    // (решение 0244, B-I4 и B-M5): проба не перебирает порты узла из списка.
    if (!url || stored.cut || (url.port !== '' && url.port !== '443') || !isAllowedDomain(url.hostname, allowedDomains)) {
      results.push({ ...base, state: 'skipped', httpStatus: null, locationHost: null, failCount: 0 });
      continue;
    }
    const outcome = await probe.probe(url, { signal });
    const locationHost = outcome.locationHost !== null && outcome.locationHost.length > HOST_MAX ? null : outcome.locationHost;
    results.push(withPrior({ ...base, ...outcome, locationHost }, before));
  }
  await withActor(system, (tx) => saveLinkResultsTx(tx, version, results));
  return { checked: results.length, broken: results.filter((r) => r.state === 'broken').length };
}

/** kb.links по версии (кнопка автора): не больше 50 ссылок. */
export async function runLinkJob(system: SystemActor, data: unknown): Promise<LinkJobResult> {
  const job = jobInputOrNull(jobInput, data, 'kb.links');
  if (!job) return { checked: 0, broken: 0 };
  const { versionId } = job;
  return checkVersion(system, versionId, LINKS_PER_VERSION_MAX, await readAllowedDomains());
}

/**
 * Ночной обход kb.links: опубликованные копии действующих статей, дольше всего не обходившиеся первыми, пока не
 * исчерпан предел ссылок ночи (500). Копия, на которую предела не хватило, ждёт следующей ночи. Пройденная копия
 * (и без ссылок) получает отметку обхода, сбой одной копии пишется в журнал процесса и обход не останавливает
 * (решение 0244, B-I3 и B-I4). Предел ночи считает только внешние ссылки (их запрашивает проба), а общий срок обрывает
 * обход до срока очереди (HDK1 М8, решение 0513).
 */
export async function runNightlyLinks(system: SystemActor, now: Date = new Date(), opts: { maxLinks?: number; maxVersions?: number; deadlineMs?: number } = {}): Promise<LinkJobResult> {
  const budget = Math.min(opts.maxLinks ?? LINKS_PER_NIGHT_MAX, LINKS_PER_NIGHT_MAX);
  const allowedDomains = await readAllowedDomains();
  const versions = await withActor(system, (tx) => nightlyVersionsTx(tx, Math.min(opts.maxVersions ?? VERSIONS_PER_NIGHT_MAX, VERSIONS_PER_NIGHT_MAX)));
  const total = { checked: 0, broken: 0, failed: 0 };
  const deadlineMs = Math.max(0, opts.deadlineMs ?? NIGHT_DEADLINE_MS);
  const deadline = Date.now() + deadlineMs;
  // Срок обрывает и запрос пробы, начатый перед самым сроком.
  const signal = AbortSignal.timeout(deadlineMs);
  let probed = 0;
  for (const versionId of versions) {
    if (Date.now() >= deadline) {
      logEvent('warn', 'kb.links_deadline', { left: versions.length - versions.indexOf(versionId) });
      break;
    }
    const left = budget - probed;
    if (left <= 0) break;
    try {
      // Копия, ссылки которой не помещаются в остаток предела, проверяется следующей ночью целиком.
      const count = await withActor(system, async (tx) => {
        const version = await versionForCheckTx(tx, versionId);
        const doc = version ? safeParseSolutionDoc(version.doc) : null;
        const links = doc?.success ? extractLinks(doc.data, { portalHosts: portalHosts() }).slice(0, LINKS_PER_VERSION_MAX) : [];
        return { all: links.length, external: links.filter((link) => link.kind === 'external').length };
      });
      if (count.external > left) break;
      probed += count.external;
      if (count.all > 0) {
        const result = await checkVersion(system, versionId, LINKS_PER_VERSION_MAX, allowedDomains, signal);
        total.checked += result.checked;
        total.broken += result.broken;
      }
    } catch (error) {
      total.failed += 1;
      logEvent('error', 'kb.links_version_failed', { versionId, error: error instanceof Error ? error.name : 'error' });
    }
    await withActor(system, (tx) => markSweptTx(tx, versionId)).catch((error: unknown) => logEvent('error', 'kb.links_sweep_mark_failed', { versionId, error: error instanceof Error ? error.name : 'error' }));
  }
  if (total.broken > 0 || total.failed > 0) logEvent('info', 'kb.links_nightly', { ...total, at: now.toISOString() });
  return { checked: total.checked, broken: total.broken };
}

/** Итоги проверки версии для экрана статьи: сотрудник с уровнем 1 в пространстве статьи. */
export async function linkReport(ctx: StaffContext, input: unknown): Promise<LinkCheckRow[]> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = versionInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    const version = await versionByIdTx(tx, article.articleId, data.locale, data.versionId);
    if (!version) throw new HdkError('not_found');
    return linkRowsTx(tx, version.versionId);
  });
}

const brokenInput = z.strictObject({
  q: z.string().trim().max(100).optional(), spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional() });

/** Нерабочие ссылки опубликованных статей видимых пространств ("Ссылки статей"): до 200, новые первыми. */
export async function listBrokenLinks(ctx: StaffContext, input: unknown): Promise<BrokenLinkRow[]> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = brokenInput.safeParse(input ?? {});
  if (!parsed.success) throw new HdkError('invalid_input');
  const { spaceCode } = parsed.data;
  return withActor(ctx.actor, async (tx) => {
    const space = spaceCode ? await spaceByCodeTx(tx, spaceCode) : null;
    if (spaceCode && !space) return [];
    return brokenLinksTx(tx, { ...(parsed.data.q ? {q:parsed.data.q} : {}), ...(space ? { spaceId: space.spaceId } : {}), limit: BROKEN_LINKS_LIST_MAX });
  });
}

export type { BrokenLinkRow, LinkCheckRow } from '../core/link-checks';
