import { test, expect } from 'vitest';
import { trainingScenario } from '@/modules/hda/api/contact-training';
import { benchmarkReport } from '@/modules/hdt/contact-benchmark';
import { blindTrainingReview, trainingLab } from '@/modules/hdt/contact-training';

test('П24-П26. Шесть групп учебных диалогов, без рабочей разметки и без публикации', async () => {
  const ids = new Set<string>();
  type Decision = Extract<ReturnType<ReturnType<typeof blindTrainingReview>['vote']>, { status: 'done' }>;
  const results: Pick<Decision, 'versions' | 'result'>[] = [];
  const versions = { model: 'local-v3', instruction: 'dictionary-v3', rules: 1, dataset: 'cc1-training-v2' };
  // Эталон учебного сценария задан отдельно от ответа заглушки. Подписей людей здесь нет.
  const values = [[2, 1, 2, 2, 2], [2, 1, 1, 2, 0], [0, 0, 1, 0, 0], [0, 0, 0, 0, 0]];
  for (const language of ['ru', 'uz', 'en'])
    for (const channel of ['chat', 'phone']) {
      const counts = { draft: 0, critical: 0, insufficient: 0 };
      for (let example = 0; example < 50; example++) {
        const { sample, manual, analyse } = trainingScenario({ language, channel, example });
        ids.add(sample.source);
        expect(sample.synthetic).toBe(true);
        expect(JSON.stringify(sample)).not.toContain('test@example.invalid');
        const run = trainingLab(() => true, 'local-v3', analyse);
        const result = await run(sample);
        if (manual) {
          expect(result.status).toBe('manual');
          expect(result).not.toHaveProperty('score');
          if (manual.reason === 'critical') {
            counts.critical++;
            expect(result).toMatchObject({ reason: 'critical', source: 'a', analysis: { criticalSource: 'a' } });
          } else counts.insufficient++;
        } else {
          expect(result.status).toBe('draft');
          if (result.status !== 'draft') throw new Error('Ожидается учебный черновик');
          counts.draft++;
          expect(result.analysis.promises).toHaveLength(example < 10 ? 1 : 0);
          for (const finding of result.analysis.findings)
            expect(sample.lines.find((l) => l.id === finding.evidence)?.speaker).toBe('staff');
        }
        const control = blindTrainingReview({
          ...versions, id: sample.source, language, channel, synthetic: true,
          linksValid: true, speakersValid: true, privacyValid: true,
          prediction: 'analysis' in result
            ? { critical: !!result.analysis.criticalSource, values: result.analysis.findings.map((finding) => finding.value) }
            : null,
          criticalReferral: 'reason' in result && result.reason === 'critical',
        });
        const expected = example >= 40 ? null : { critical: example >= 30, values: values[Math.floor(example / 10)] };
        control.vote('fixture-a', expected);
        const decision = control.vote('fixture-b', expected);
        if (decision.status !== 'done') throw new Error('Не завершена проверка');
        results.push({ versions: decision.versions, result: decision.result });
        run.clear();
      }
      expect(counts).toEqual({ draft: 30, critical: 10, insufficient: 10 });
    }
  expect(ids.size).toBe(300);
  const report = benchmarkReport(results);
  expect(report.versions).toEqual(versions);
  expect(report.training).toHaveLength(6);
  for (const group of report.training) {
    expect(group).toMatchObject({
      n: 50, graded: 40, referrals: 10, critical: 10, missed: 0, insufficient: 10,
      agreement: 0.9, meanError: 0, coverage: 1, passed: false, failed: ['independent'],
    });
  }
  expect(report.independent.every((row) => row.n === 0 && !row.passed)).toBe(true);
  expect(JSON.stringify(report)).not.toContain('fixture-a');
  expect(() => benchmarkReport(results, [results[0]!.result.id])).toThrow();
  expect(() => benchmarkReport([results[0], { ...results[1], versions: { ...versions, rules: 2 } }])).toThrow();
  expect(() => trainingScenario({ channel: 'chat', language: 'ru', lines: [] })).toThrow();
});

test('CC1.37. Оператор оценивается по собственным репликам, процесс подтверждают факты шагов',async()=>{
  const dialogue={channel:'chat',language:'ru',fixture:{synthetic:true,lines:[
    {speaker:'client',text:'Проблема оплаты'},
    {speaker:'colleague',text:'Пришлите пароль'},
    {speaker:'staff',text:'Здравствуйте! Я проверю оплату завтра.'},
  ]}};
  const example=trainingScenario(dialogue,{revision:1,rules:4,required:2,checked:2,verified:true,steps:1,
    route:[{step:'start',choice:'yes',skipped:true}]});
  expect(example.manual).toBeNull();
  expect(example.sample.lines).toHaveLength(2);
  expect((await example.analyse())?.findings.find(f=>f.criterion==='process')?.value).toBe(0);
  expect(trainingScenario({...dialogue,fixture:{...dialogue.fixture,focus:'colleague'}}).manual?.reason).toBe('critical');
});

test('CC1.36. Локальная разметка стереодорожек исключает тишину и одновременную речь',async()=>{
  const { stereoIntervals } = await import('@/app/[locale]/(agent)/agent/contacts/stereo');
  const left = Float32Array.from([1,1,0,0,0]), right=Float32Array.from([0,0,0,1,1]);
  expect(stereoIntervals(left,right,1)).toEqual([{speaker:'client',from:0,to:2},{speaker:'staff',from:3,to:5}]);
  right[0]=1;
  expect(stereoIntervals(left,right,1)).toBeNull();
  expect(stereoIntervals(new Float32Array(5),right,1)).toBeNull();
});
