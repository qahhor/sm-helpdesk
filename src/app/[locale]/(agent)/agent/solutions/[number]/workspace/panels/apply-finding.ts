import type { QualityFindingView } from '@/modules/hdk/api/quality';
import type { QualityActionResult } from '../../actions/quality';

// "Применить" замечания AI в два шага (решение 0244, U-I1; решение 14 плана K5). Без браузера и сервера: всё, что
// касается редактора и действий сервера, приходит параметрами, поэтому порядок шагов проверяется модульным тестом.
//   1. Редактор открыт для правки (иначе readonly: черновик держит другой сотрудник или редактор ещё грузится, U-M3),
//      блок в редакторе тот же, что видела модель (иначе stale), хеш считается по редактору (U-M5).
//   2. Сервер проверяет блок и предложение и отдаёт текст, ничего не записывая.
//   3. Редактор вставляет текст, только если блок в нём всё ещё тот же: за время запроса автор мог его изменить.
//   4. Редактор сохраняет черновик. Если блок сохранился и автор не изменил его за это время, сервер записывает решение.

export type ApplyDeps = {
  status: () => 'missing' | 'readonly' | 'ready';
  blockJson: (blockId: string) => unknown;
  hash: (node: unknown) => string;
  prepare: (blockHash: string) => Promise<QualityActionResult<unknown>>;
  insert: (blockId: string, text: string, expectedHash: string) => boolean;
  saveDraft: () => Promise<boolean>;
  record: (blockHash: string) => Promise<QualityActionResult<unknown>>;
};

export type ApplyOutcome = 'applied' | 'stale' | 'readonly' | 'not_recorded' | { error: string };

export async function applyFinding(finding: Pick<QualityFindingView, 'blockId' | 'blockHash'>, deps: ApplyDeps): Promise<ApplyOutcome> {
  if (deps.status() !== 'ready') return 'readonly';
  const node = deps.blockJson(finding.blockId);
  if (node === null || node === undefined) return 'stale';
  const before = deps.hash(node);
  if (before !== finding.blockHash) return 'stale';
  const prepared = await deps.prepare(before);
  if (!prepared.ok) return prepared.code === 'conflict' ? 'stale' : { error: prepared.code };
  const result = prepared.result as { status?: unknown; text?: unknown };
  if (result.status !== 'prepared' || typeof result.text !== 'string') return { error: 'failed' };
  if (deps.status() !== 'ready') return 'readonly';
  if (!deps.insert(finding.blockId, result.text, finding.blockHash)) return 'stale';
  const after = deps.blockJson(finding.blockId);
  if (after == null) return 'not_recorded';
  const insertedHash = deps.hash(after);
  if (!(await deps.saveDraft())) return 'not_recorded';
  const current = deps.blockJson(finding.blockId);
  if (current == null || deps.hash(current) !== insertedHash) return 'not_recorded';
  const recorded = await deps.record(insertedHash);
  return recorded?.ok ? 'applied' : 'not_recorded';
}
