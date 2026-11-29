import 'server-only';
import type { Tx } from '@/db/client';
import type { Readiness } from '../../checks';
import type { SolutionDoc } from '../../doc-schema';
import type { ArticleRow } from '../editor';
import { reusableReadiness } from './reusable';

// Модуль hdk, слой core: пункты панели готовности сверх readiness() этапа 1 (веха K1, задача 0). Каждый пункт в своём
// файле этой папки и строкой в перечне READINESS_ITEMS: K1 и K2 добавляют пункты, не трогая reviewTx. В K0 пусто.

/** Пункт готовности: ok выполнен; blocking: невыполненный пункт закрывает публикацию. */
export type ReadinessItem = {
  key: string;
  check: (tx: Tx, input: { article: ArticleRow; title: string; doc: SolutionDoc }) => Promise<{ ok: boolean; blocking: boolean }>;
};

/** Пункты перечня. Веха K1, задача 6: повторно используемые блоки опубликованы на языке и не уже статьи. */
export const READINESS_ITEMS: readonly ReadinessItem[] = [reusableReadiness];

/**
 * Готовность с пунктами перечня. Пустой перечень оставляет готовность прежней (тот же объект). Пункты попадают в
 * items под своим ключом; невыполненный закрывающий пункт снимает ready.
 */
export async function withReadinessItemsTx(tx: Tx, input: { article: ArticleRow; title: string; doc: SolutionDoc }, base: Readiness): Promise<Readiness> {
  if (READINESS_ITEMS.length === 0) return base;
  const items: Record<string, boolean> = { ...base.items };
  let ready = base.ready;
  for (const item of READINESS_ITEMS) {
    const result = await item.check(tx, input);
    items[item.key] = result.ok;
    if (!result.ok && result.blocking) ready = false;
  }
  return { ...base, items: items as Readiness['items'], ready };
}
