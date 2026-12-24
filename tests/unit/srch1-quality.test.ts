import { expect, test } from 'vitest';
import { nameCodes, searchRank } from '@/lib/search';
import { kinds, selectionSet } from '../fixtures/srch1';

for (const lang of ['ru', 'uz', 'en'] as const) {
  const { rows, cases } = selectionSet(lang);
  test.each(kinds)(lang + ' / %s, контрольная десятка подбора', kind => {
    const samples = cases.filter(entry => entry.kind === kind);
    expect(samples).toHaveLength(10);
    const failed: string[] = [];
    for (const { q, id } of samples) {
      const hits = rows.flatMap(row => {
        const score = searchRank(row.label, q, row.name ? 'name' : 'text');
        return score === null ? [] : [{ id: row.id, score }];
      }).sort((a, b) => a.score - b.score);
      if (kind === 'words') expect(hits[0]?.id).toBe(id);
      if (kind === 'sound') {
        const label = rows.find(row => row.id === id)!.label;
        expect(nameCodes(label).some(code => nameCodes(q).includes(code)), label + ' / ' + q).toBe(true);
      }
      if (id ? !hits.slice(0, 5).some(hit => hit.id === id) : hits.length) failed.push(q);
    }
    expect(failed, failed.join(', ')).toHaveLength(0);
  });
}
