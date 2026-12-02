import 'server-only';
import type { Tx } from '@/db/client';
import type { Readiness } from '../../checks';
import type { SolutionDoc } from '../../doc-schema';
import type { ArticleRow } from '../editor';
import { glossaryItem } from './glossary';
import { linksItem } from './links';
import { mediaAltItem } from './media-alt';
import { mediaPiiItem } from './media-pii';
import { qualityItem } from './quality';
import { reusableReadiness } from './reusable';
import { screenshotsItem } from './screenshots';
import { summaryItem } from './summary';

// Модуль hdk, слой core: пункты панели готовности сверх readiness() этапа 1 (веха K1, задача 0). Каждый пункт в своём
// файле этой папки и строкой в перечне READINESS_ITEMS: K1 и K2 добавляют пункты, не трогая reviewTx. В K0 пусто.

/** Что проверяет пункт: статья и текст версии. summary: поле "коротко" версии (веха K1, задача 2). */
export type ReadinessInput = { article: ArticleRow; title: string; doc: SolutionDoc; summary?: string };

/**
 * Пункт готовности: ok выполнен; blocking: невыполненный пункт закрывает публикацию; confirm: невыполненный пункт
 * требует подтверждения при публикации, как находки текста (веха K1, задача 8).
 */
export type ReadinessItem = {
  key: string;
  check: (tx: Tx, input: ReadinessInput) => Promise<{ ok: boolean; blocking: boolean; confirm?: boolean }>;
};

/**
 * Пункты перечня. Веха K1: задача 2 поле "коротко" (KB-61), задача 6 повторно используемые блоки опубликованы на языке
 * и не уже статьи, задача 4 описание изображений статьи для читателей, задача 8 находки персональных данных на снимках.
 * Веха K5 (задача 0): термины глоссария (поток Б), ссылки и снимки из старой версии (поток Г), проверка качества
 * (поток В); все четыре предупреждают и публикацию не закрывают.
 */
export const READINESS_ITEMS: readonly ReadinessItem[] = [summaryItem, reusableReadiness, mediaAltItem, mediaPiiItem, glossaryItem, linksItem, screenshotsItem, qualityItem];

/**
 * Готовность с пунктами перечня. Пустой перечень оставляет готовность прежней (тот же объект). Пункты попадают в
 * items под своим ключом; невыполненный закрывающий пункт снимает ready.
 */
export async function withReadinessItemsTx(tx: Tx, input: ReadinessInput, base: Readiness): Promise<Readiness> {
  if (READINESS_ITEMS.length === 0) return base;
  const items: Record<string, boolean> = { ...base.items };
  const extra: NonNullable<Readiness['extra']> = [];
  let ready = base.ready;
  let needsConfirm = base.needsConfirm;
  for (const item of READINESS_ITEMS) {
    const result = await item.check(tx, input);
    items[item.key] = result.ok;
    extra.push({ key: item.key, ok: result.ok, blocking: result.blocking });
    if (!result.ok && result.blocking) ready = false;
    if (!result.ok && result.confirm) needsConfirm = true;
  }
  return { ...base, items: items as Readiness['items'], ready, needsConfirm, extra };
}
