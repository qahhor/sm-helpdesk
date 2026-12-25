import 'server-only';
// Модуль hdk, слой api: источник выгрузки статьи и раздела (перенесён из core, HDK1 К9: транзакции читателя и системы
// открываются здесь, в слое api).
import { createHash } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { env } from '@/env';
import { isLocale, type Locale } from '@/i18n/locales';
import { getStorage } from '@/modules/hdc/api';
import { collectArticleLinks, collectImageFileIds, safeParseSolutionDoc, type Mark, type SolutionDoc, type TextNode } from '../doc-schema';
import { HdkError } from '../error';
import { MEDIA_MAX_BYTES, MEDIA_STORED_PREFIXES } from '../pref';
import { kbMedia } from '../schema';
import { parseSolutionRef } from '../slug';
import type { TransferExportDocument } from '../transfer/model';
import { absoluteUrl, helpArticlePath, publicArticlePath } from '../urls';
import { exportCopiesTx, readerLinkTargetsTx } from '../core/reader';

export type ExportReader = ClientActor | StaffActor;
export type ExportTarget = { target: 'section' | 'article'; targetNumber: number; locale: Locale };
const system = { type: 'system', job: 'kb.export', wide: 'self' } as const;

function articleUrl(actor: ExportReader, locale: Locale, number: number, slug: string, isPublic = false) {
  if (isPublic) return absoluteUrl(env.HUB_URL, publicArticlePath(locale, number, slug));
  return absoluteUrl(env.HUB_URL, actor.type === 'client' ? helpArticlePath(locale, number, slug) : `/${locale}/agent/solutions/${number}`);
}

function articleReference(href: string): number | null | undefined {
  const home = new URL(env.HUB_URL);
  const url = new URL(href, home);
  if (url.host !== home.host) return undefined;
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    pathname = url.pathname;
  }
  const parts = pathname.split('/').filter(Boolean);
  if (isLocale(parts[0] ?? '')) parts.shift();
  const [zone, collection, ref] = parts;
  if (!((zone === 'help' || zone === 'kb') && collection === 'a') && !(zone === 'agent' && collection === 'solutions')) return undefined;
  if (!ref) return undefined;
  return parseSolutionRef(ref.replace(/\.md$/, ''))?.number ?? null;
}

function ordinaryArticleLinks(doc: SolutionDoc): Array<{ node: TextNode; number: number | null }> {
  const references: Array<{ node: TextNode; number: number | null }> = [];
  const visit = (node: { type: string; content?: unknown }) => {
    if (node.type === 'text') {
      const text = node as TextNode;
      const link = text.marks?.find((mark) => mark.type === 'link');
      if (!link) return;
      const number = articleReference(link.attrs.href);
      if (number !== undefined) references.push({ node: text, number });
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  doc.blocks.forEach(visit);
  return references;
}

/** Сначала транзакция читателя отбирает копии и ссылки. Медиаданные извлекаются только для file_ids этих копий. */
export async function exportSource(actor: ExportReader, target: ExportTarget, originalNumbers?: readonly number[]) {
  const selected = await withActor(actor, async (tx) => {
    const found = await exportCopiesTx(tx, target.target, target.targetNumber, target.locale);
    if (!found) return null;
    const required = originalNumbers && new Set(originalNumbers);
    const copies = required ? found.copies.filter((row) => required.has(row.number)) : found.copies;
    if (required && required.size !== copies.length) return null;
    const fileIds = new Set<string>();
    const linkIds = new Set<number>();
    const ordinaryLinks: ReturnType<typeof ordinaryArticleLinks> = [];
    const articles = copies.map((row) => {
      const parsed = safeParseSolutionDoc(row.doc);
      if (!parsed.success) throw new HdkError('invalid_input');
      for (const id of collectImageFileIds(parsed.data)) {
        if (!row.fileIds.includes(id)) throw new HdkError('not_found');
        fileIds.add(id);
      }
      for (const n of collectArticleLinks(parsed.data)) linkIds.add(n);
      for (const reference of ordinaryArticleLinks(parsed.data)) {
        ordinaryLinks.push(reference);
        if (reference.number !== null) linkIds.add(reference.number);
      }
      return { number: row.number, title: row.title, locale: row.locale, productVersion: row.productVersion,
        publishedOn: row.publishedOn.toISOString(), summary: row.summary, doc: parsed.data,
        url: articleUrl(actor, row.locale, row.number, row.slug, row.audience === 'public'), sections: found.paths.get(row.sectionId) ?? [] };
    });
    const links = await readerLinkTargetsTx(tx, [...linkIds], target.locale);
    const articleLinks = Object.fromEntries([...links].sort(([a], [b]) => a-b)
      .map(([n, row]) => [String(n), articleUrl(actor, row.locale, n, row.slug, row.audience === 'public')]));
    for (const { node, number } of ordinaryLinks) {
      const href = number !== null ? articleLinks[String(number)] : undefined;
      node.marks = node.marks?.flatMap((mark): Mark[] => mark.type !== 'link' ? [mark] : href ? [{ type: 'link', attrs: { href } }] : []);
    }
    const model: TransferExportDocument = { scope: target.target, locale: target.locale, title: found.title, articles, articleLinks, images: {} };
    return { model, versions: copies.map((c) => c.versionId), ids: [...fileIds] };
  });
  if (!selected) return null;
  const found = selected.ids.length ? await withActor(actor.type === 'client' ? system : actor, (tx) => tx.select({
    id: kbMedia.mediaId, key: kbMedia.storageKey, mime: kbMedia.mime, size: kbMedia.size, hash: kbMedia.sha256,
    scan: kbMedia.scanStatus, audience: kbMedia.audience,
  }).from(kbMedia).where(inArray(kbMedia.mediaId, selected.ids)).orderBy(kbMedia.mediaId)) : [];
  // Изображение без чистой проверки, вне хранилища статей или закрытое для читателя в файл не попадает, а выгрузка
  // продолжается без него, как страница статьи (решение 0253). Прежде одно такое изображение роняло весь раздел.
  const media = found.filter((m) => m.scan === 'clean' && MEDIA_STORED_PREFIXES.some((p) => m.key.startsWith(p))
    && m.size <= MEDIA_MAX_BYTES && (actor.type !== 'client' || m.audience === 'public' || m.audience === 'clients'));
  const fingerprint = createHash('sha256').update(JSON.stringify([selected.model, selected.versions, media])).digest('hex');
  return { model: selected.model, media, fingerprint };
}

export async function readExportImage(image: { key: string; size: number; hash: string | null }) {
  const { body } = await getStorage().stream(image.key);
  const bytes = new Uint8Array(image.size);
  const reader = body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > bytes.length - offset) {
        await reader.cancel();
        throw new HdkError('not_found');
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== image.size || (image.hash && createHash('sha256').update(bytes).digest('hex') !== image.hash)) throw new HdkError('not_found');
  return bytes;
}
