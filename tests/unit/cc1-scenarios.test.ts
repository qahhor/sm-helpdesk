import { test, expect } from 'vitest';
import { trainingScenario } from '@/modules/hda/api/contact-training';
import { trainingLab } from '@/modules/hdt/contact-training';

test('П24-П26. Шесть групп учебных диалогов, без рабочей разметки и без публикации', async () => {
  const ids = new Set<string>();
  for (const language of ['ru', 'uz', 'en'])
    for (const channel of ['chat', 'phone']) {
      const counts = { draft: 0, critical: 0, insufficient: 0 };
      for (let example = 0; example < 50; example++) {
        const { sample, manual, analyse } = trainingScenario({ language, channel, example });
        ids.add(sample.source);
        expect(sample.synthetic).toBe(true);
        expect(JSON.stringify(sample)).not.toContain('test@example.invalid');
        const run = trainingLab(() => true, 'local-v2', analyse);
        const result = await run(sample);
        if (manual) {
          expect(result.status).toBe('manual');
          expect(result).not.toHaveProperty('score');
          if (manual.reason === 'critical') counts.critical++;
          else counts.insufficient++;
        } else {
          expect(result.status).toBe('draft');
          if (result.status !== 'draft') throw new Error('Ожидается учебный черновик');
          counts.draft++;
          expect(result.analysis.promises).toHaveLength(example < 10 ? 1 : 0);
          for (const finding of result.analysis.findings)
            expect(sample.lines.find((l) => l.id === finding.evidence)?.speaker).toBe('staff');
        }
        run.clear();
      }
      expect(counts).toEqual({ draft: 30, critical: 10, insufficient: 10 });
    }
  expect(ids.size).toBe(300);
  expect(() => trainingScenario({ channel: 'chat', language: 'ru', lines: [] })).toThrow();
});
