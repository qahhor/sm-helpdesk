import * as z from 'zod';

// Форматы tests/eval. Из файла берём только числа, режим и язык. Ни одной строки из проверочных вопросов.
const amount = z.number().int().min(0).max(10000000);
const locale = z.enum(['ru','uz','en']);
const totals = z.object({needAnswer:amount,correct:amount,needHandoff:amount,answeredInstead:amount});
const mode = z.enum(['stub','real']);
const thresholds = z.array(z.object({passed:z.boolean().nullable()})).min(1).max(100);
const input = z.union([
  z.object({mode,byLocale:z.partialRecord(locale,totals),thresholds}),
  z.object({mode,thresholds,questions:z.array(z.object({})),attacks:z.array(z.object({}))}),
  z.object({locales:z.array(z.object({locale,total:amount,hits:amount})).min(1).max(3),falseShow:z.object({total:amount,shown:amount})}),
]);
export function parseEvaluation(data: unknown) {
  const parsed=input.safeParse(data);
  if (!parsed.success) return null;
  const report=parsed.data;
  const rows:{name:string;locale:string;n:number;total:number}[]=[];
  if ('locales' in report) {
    for (const r of report.locales) rows.push({name:'benchSearch',locale:r.locale,n:r.hits,total:r.total});
    rows.push({name:'benchNone',locale:'',n:report.falseShow.shown,total:report.falseShow.total});
  } else {
    if ('byLocale' in report) for (const [lang,r] of Object.entries(report.byLocale)) {
      rows.push({name:'benchHit',locale:lang,n:r.correct,total:r.needAnswer});
      rows.push({name:'benchMiss',locale:lang,n:r.answeredInstead,total:r.needHandoff});
    }
    const known=report.thresholds.filter(t=>t.passed!==null);
    rows.push({name:'benchPass',locale:'',n:known.filter(t=>t.passed).length,total:known.length});
  }
  if(rows.some(r=>r.n>r.total))return null;
  return {demo:'mode' in report&&report.mode==='stub',rows};
}
