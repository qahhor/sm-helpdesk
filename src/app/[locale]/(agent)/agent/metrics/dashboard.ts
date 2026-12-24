/** Переход между периодами. Пагинация, открытая очередь и конкретная группа относятся к прошлой выборке. */
export function reviewSelection(metric?:string,by?:string) {
  const selected:Record<string,string> = {};
  if (metric && ['response','resolution','rating'].includes(metric)) selected.metric = metric;
  if (by && ['module','priority','channel'].includes(by)) selected.by = by;
  return selected;
}

export function periodLink(path:string,days:string,line:string,noProblems:boolean,selected:Record<string,string>){
  const params = new URLSearchParams({period:days, ...selected});
  if (line==='sales') params.set('line','sales');
  if (noProblems) params.set('noProblems','on');
  return path+'?'+params.toString();
}

export const staffGroups = {
  activity:['assigned','resolved','firstResponses','replies','notes','workdays'],
  timely:['firstResponses','firstResponseMedian','firstResponseSla','resolutionSla'],
  quality:['resolved','csatCount','csatAverage','reopened'],
} as const;

export function staffSelection(name:string,find:string) {
  const normalize = (s:string) => s.normalize('NFKC').toLocaleLowerCase().replace(/[‘’ʻʼ]/g,"'").replace(/ё/g,'е');
  const person = normalize(name);
  return normalize(find).trim().split(/\s+/).every(term=>person.includes(term));
}
