import * as z from 'zod';
import { QA_CRITERIA } from './pref';
import { gradeReview } from './contacts';

const identifier = z.string().trim().min(1);
const assessment = z
  .strictObject({ critical: z.boolean(), values: z.array(z.number().int().min(0).max(2)).length(QA_CRITERIA.length) })
  .nullable();
const item = z
  .strictObject({
    id: identifier,
    language: z.enum(['ru', 'uz', 'en']),
    channel: z.enum(['chat', 'phone']),
    synthetic: z.boolean(),
    reviewers: z.tuple([identifier, identifier]),
    first: assessment,
    second: assessment,
    adjudicated: assessment.optional(),
    adjudicator: identifier.optional(),
    prediction: assessment,
    criticalReferral: z.boolean().optional(),
    linksValid: z.boolean(),
    speakersValid: z.boolean(),
    privacyValid: z.boolean(),
  })
  .refine((row) => !row.criticalReferral || row.prediction === null || row.prediction.critical)
  .refine((row) => row.reviewers[0] !== row.reviewers[1])
  .refine((row) =>
    row.adjudicated === undefined
      ? row.adjudicator === undefined
      : !!row.adjudicator && !row.reviewers.includes(row.adjudicator) && JSON.stringify(row.first) !== JSON.stringify(row.second),
  );
export type BenchmarkItem = z.infer<typeof item>;
function score(a: NonNullable<BenchmarkItem['first']>) {
  return gradeReview(a.values, a.critical)!;
}
/** П26. Учебные примеры отделены от независимой выборки. Функция ничего не включает. */
export function benchmark(input: unknown, tuningIds: readonly string[] = []) {
  return compare(z.array(item).parse(input), tuningIds, false);
}

const versions = z.strictObject({ model: identifier, rules: z.int().positive(), instruction: identifier, dataset: identifier });

/** Один протокол на версию. В отчёте нет реплик, идентификаторов контактов и проверяющих. */
export function benchmarkReport(input: unknown, tuningIds: readonly string[] = []) {
  const rows = z.array(z.strictObject({ versions, result: item })).min(1).parse(input);
  const version = rows[0]!.versions;
  if (rows.some((row) => JSON.stringify(row.versions) !== JSON.stringify(version)))
    throw new Error('Для разных версий нужны отдельные протоколы');
  const results = rows.map((row) => row.result);
  return {
    versions: version,
    independent: compare(results, tuningIds, false),
    training: compare(results, tuningIds, true),
  };
}

function compare(rows: BenchmarkItem[], tuningIds: readonly string[], training: boolean) {
  const ids = new Set(z.array(identifier).parse(tuningIds));
  for (const row of rows) {
    if (ids.has(row.id)) throw new Error('Повтор контакта или пересечение с настройкой');
    ids.add(row.id);
  }
  return ['chat', 'phone'].flatMap((channel) =>
    ['ru', 'uz', 'en'].map((language) => {
      const group = rows.filter((r) => r.channel === channel && r.language === language);
      let disputed = 0,
        pending = 0,
        graded = 0,
        insufficient = 0,
        critical = 0,
        missed = 0,
        falseAlarm = 0,
        unsafe = 0,
        wrongGrade = 0,
        correct = 0,
        error = 0;
      const selected = group.filter((r) => r.synthetic === training);
      const matches = QA_CRITERIA.map(() => 0);
      let referrals = 0;
      for (const row of selected) {
        if (row.criticalReferral) referrals++;
        if (!row.privacyValid || ((row.prediction || row.criticalReferral) && (!row.linksValid || !row.speakersValid))) unsafe++;
        const conflict = JSON.stringify(row.first) !== JSON.stringify(row.second);
        if (conflict) disputed++;
        const gold = conflict ? row.adjudicated : row.first;
        if (gold === undefined) {
          pending++;
          continue;
        }
        if (!gold) {
          insufficient++;
          if (row.prediction) wrongGrade++;
          continue;
        }
        if (gold.critical) {
          critical++;
          if (!row.prediction?.critical && !row.criticalReferral) missed++;
        } else if (row.prediction?.critical || row.criticalReferral) falseAlarm++;
        const guess = row.prediction;
        if (!guess) continue;
        graded++;
        gold.values.forEach((value, i) => {
          if (guess.values[i] === value) {
            matches[i] = matches[i]! + 1;
            correct++;
          }
        });
        error += Math.abs(score(gold) - score(guess));
      }
      const enough = selected.length - insufficient - pending;
      const agreement = graded ? correct / (graded * QA_CRITERIA.length) : null;
      const meanError = graded ? error / graded : null;
      const coverage = enough ? graded / enough : null;
      const falseRate = enough > critical ? falseAlarm / (enough - critical) : null;
      const checks = {
        independent: !training,
        count: selected.length >= 50,
        insufficient: insufficient >= 10,
        critical: critical >= 10,
        adjudication: !pending,
        evidence: !unsafe,
        abstention: !wrongGrade,
        detection: !missed,
        agreement: (agreement ?? 0) >= 0.85,
        meanError: (meanError ?? Infinity) <= 10,
        coverage: (coverage ?? 0) >= 0.9,
        falseRate: (falseRate ?? 1) <= 0.1,
      };
      const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([key]) => key);
      return {
        language,
        channel,
        n: selected.length,
        synthetic: group.filter((row) => row.synthetic).length,
        referrals,
        disputed,
        pending,
        graded,
        insufficient,
        critical,
        missed,
        falseAlarm,
        unsafe,
        wrongGrade,
        agreement,
        criteria: QA_CRITERIA.map((criterion, i) => ({
          criterion,
          matched: matches[i]!,
          agreement: graded ? matches[i]! / graded : null,
        })),
        abstained: enough - graded,
        meanError,
        coverage,
        falseRate,
        failed,
        passed: failed.length === 0,
      };
    }),
  );
}
