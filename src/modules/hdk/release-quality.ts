type Item={reason:string;ready:boolean;translated:readonly string[]};

export function readiness(requiredLanguages:readonly string[],titles:readonly string[],items:Item[]) {
  const languages=requiredLanguages.map(locale=>{
    const title=titles.includes(locale);
    const missing=items.filter(i=>!i.translated.includes(locale)).length;
    return {locale,title,missing,ready:!!items.length&&title&&!missing};
  });
  const pending=items.filter(i=>i.reason==='pending').length;
  const docs=items.filter(i=>i.reason==='required');
  const verified=docs.filter(i=>i.ready).length;
  const state=!items.length?'empty':pending||verified<docs.length||!languages.length||languages.some(l=>!l.ready)?'attention':'ready';
  return {languages,pending,classified:items.length-pending,required:docs.length,verified,state};
}

export function checkTotals(rows:{verdict:string;done:boolean;dueNow:boolean;late:boolean}[]) {
  const applicable=rows.filter(c=>c.verdict!=='unaffected');
  const due=applicable.filter(c=>c.dueNow);
  return {
    applicable:applicable.length,done:applicable.filter(c=>c.done).length,due:due.length,
    timely:due.filter(c=>c.done&&!c.late).length,overdue:due.filter(c=>!c.done&&c.late).length,
    late:due.filter(c=>c.done&&c.late).length,future:applicable.length-due.length,excluded:rows.length-applicable.length,
  };
}
