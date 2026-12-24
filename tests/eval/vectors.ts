import { teiModel } from './score';

/** У локального снимка TEI может не выставлять model_sha. */
export function teiRevision(info: unknown): string {
  teiModel(info);
  const { model_id, model_sha } = info as { model_id: string; model_sha?: unknown };
  const snapshot = model_id.match(/\/snapshots\/([0-9a-f]{40})\/?$/u)?.[1];
  const revision = model_sha ?? snapshot;
  if (typeof revision !== 'string' || !/^[0-9a-f]{40}$/u.test(revision) || (snapshot && revision !== snapshot))
    throw new Error('TEI не подтвердил версию BGE-M3');
  return revision;
}

export type VectorRow = { text: string; vector: readonly number[] | null };

export function verifyCorpus(expected: ReadonlyMap<string, VectorRow>, actual: (VectorRow & { id: string })[]) {
  const pending = new Map(expected);
  if (!pending.size || pending.size !== actual.length) throw new Error('Неполный корпус решений');
  for (const row of actual) {
    const original = pending.get(row.id);
    if (!original) throw new Error('Состав корпуса решений изменился');
    verifyVectors([row], [original]);
    pending.delete(row.id);
  }
}

/** pgvector хранит float32. Сравниваем после того же округления, без допуска на подмену вектора. */
export function verifyVectors(expected: VectorRow[], received: VectorRow[]) {
  if (!expected.length || expected.length !== received.length) throw new Error('Неполное покрытие векторами');
  for (const [i, row] of expected.entries()) {
    const { text, vector } = received[i]!;
    if (text !== row.text || row.vector?.length !== 1024 || vector?.length !== 1024 ||
        !vector.every((v, j) => Number.isFinite(v) && Math.fround(v) === Math.fround(row.vector![j]!)) ||
        Math.abs(Math.hypot(...vector) - 1) > 0.01)
      throw new Error('Не подтверждён вектор BGE-M3 размерности 1024');
  }
}
