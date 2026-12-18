import { budget, checkValue, fieldPath, own, record, resolve, uncertain, type Budget, type Dict, type Finding } from './schema-example';

type Place = { at:'request'|'response'|'parameter'; status?:string; media?:string; path:string };
type Detail = Place & Finding & { index:number };
type Gap = 'purpose'|'authorization'|'path'|'success'|'errors'|'migration'|'body'|'samples';
export type Quality = {
  state:'valid'|'invalid'|'partial'|'missing';
  passed:number; failed:number; unknown:number; missing:number;
  issues: Detail[]; gaps:Gap[]; truncated:boolean;
};
const json = (key:string) => /^(?:application\/json|[a-z0-9.-]+\/[a-z0-9.+-]+\+json)$/i.test(key);
const statusCode = (key:string) => /^(?:[1-5](?:\d\d|XX)|default)$/.test(key);
const entries = (v:unknown) => record(v)?Object.entries(v):[];
const text = (v:unknown) => typeof v==='string' && !!v.trim();
const atRequest:Place={at:'request',path:'$'};
const unknown = (code:Finding['code'],path='$'):Finding[] => [{code,path}];

function inspection(root:Dict, work:Budget) {
  const summary:Quality={state:'missing',passed:0,failed:0,unknown:0,missing:0,issues:[],gaps:[],truncated:false};
  let seen=0;
  function add(place:Place, issues:Finding[]) {
    ++seen;
    if (seen>100) { summary.truncated=true; return; }
    if (!issues.length) summary.passed++;
    else if (issues.every(f=>uncertain(f.code))) summary.unknown++;
    else summary.failed++;
    for (const f of issues) {
      if (summary.issues.length>=12) { summary.truncated=true; break; }
      summary.issues.push({...place,...f,index:seen});
    }
  }
  function more() {
    if (seen<100 && work.left-- > 0) return true;
    if (!summary.truncated) add(atRequest,unknown('limit'));
    summary.truncated=true;
    return false;
  }
  function verify(place:Place,schema:unknown,value:unknown) {
    if (more()) add(place,checkValue(root,schema,value,place.at!=='response',place.path,work));
  }
  function result() {
    summary.state=summary.failed?'invalid':summary.unknown||summary.truncated?'partial':
      !summary.passed?'missing':summary.missing?'partial':'valid';
    return summary;
  }
  return {summary,add,more,verify,result};
}

export function inspectOperation(root:Dict,group:Dict,op:Dict,key:string,work=budget()):Quality {
  const {summary,add,more,verify,result}=inspection(root,work);
  const gap=(g:Gap)=>{if(!summary.gaps.includes(g)) summary.gaps.push(g);};
  const responses=entries(op.responses).filter(([k])=>statusCode(k));
  if (!text(op.summary) && !text(op.description)) gap('purpose');
  if (!Array.isArray(op.security??root.security)) gap('authorization');
  if (!responses.some(([k])=>k.startsWith('2'))) gap('success');
  if (!responses.some(([k])=>/^[45]|^default$/.test(k))) gap('errors');
  if (op.deprecated===true && !text(op.description)) gap('migration');

  // Вложенная подсказка ничего не доказывает про всё тело. Проверяем её отдельно,
  // отсутствие полного примера по-прежнему учитываем в счётчике пропусков.
  function fieldExamples(schema:unknown,place:Place,parents:Set<Dict>) {
    const s=resolve(root,schema);
    if (!record(s) || parents.has(s) || !more()) return;
    if (parents.size>24) { add(place,unknown('limit',place.path)); return; }
    if (parents.size) {
      if (Object.hasOwn(s,'example')) verify(place,schema,s.example);
      if (Array.isArray(s.examples)) for (const sample of s.examples) {
        if (!more()) break;
        verify(place,schema,sample);
      }
    }
    parents.add(s);
    for (const [name,child] of entries(s.properties)) {
      if (!more()) break;
      fieldExamples(child,{...place,path:fieldPath(place.path,name)},parents);
    }
    if (s.items) fieldExamples(s.items,{...place,path:place.path+'[*]'},parents);
    for (const key of ['allOf','anyOf','oneOf']) {
      const variants=s[key];
      if (Array.isArray(variants)) for (const variant of variants) {
        if (!more()) break;
        fieldExamples(variant,place,parents);
      }
    }
    parents.delete(s);
  }

  function examples(media:Dict,place:Place) {
    const schema=media.schema;
    const fallback=resolve(root,schema);
    const validate=(v:unknown)=>{
      if (place.media && !json(place.media)) add(place,unknown('unsupported'));
      else verify(place,schema,v);
    };
    if (Object.hasOwn(media,'example') && 'examples' in media) add(place,unknown('ambiguous',place.path));
    else if (Object.hasOwn(media,'example')) validate(media.example);
    else if ('examples' in media) {
      const list=entries(media.examples);
      if (!list.length) add(place,unknown('schema',place.path));
      for (const [,raw] of list) {
        if (!more()) break;
        const ex=resolve(root,raw);
        if (!record(ex)) add(place,unknown('reference',place.path));
        else if ('externalValue' in ex) add(place,unknown('external',place.path));
        else if ('value' in ex) validate(ex.value);
        else add(place,unknown('schema',place.path));
      }
    } else if (record(fallback) && Array.isArray(fallback.examples) && fallback.examples.length) {
      for (const sample of fallback.examples) {
        if (!more()) break;
        validate(sample);
      }
    } else if (record(fallback) && Object.hasOwn(fallback,'example')) validate(fallback.example);
    else if (schema!==undefined && fallback===undefined) add(place,unknown('reference',place.path));
    else {
      summary.missing++;
      gap('samples');
      if (!place.media || json(place.media)) fieldExamples(schema,place,new Set());
    }
  }

  function content(raw:unknown,place:Place) {
    const obj=resolve(root,raw);
    if (!record(obj)) { add(place,unknown('reference')); return; }
    const types=entries(obj.content);
    if (!types.length && place.at==='request') { add(place,unknown('schema')); gap('body'); }
    for (const [mime,m] of types) {
      if (!more()) return;
      const media=mime.split(';')[0]!.trim().toLowerCase();
      const slot={...place,media:json(media)&&media.length<=72?media:'other'};
      if (!record(m)) { add(slot,unknown('schema')); continue; }
      if (m.schema===undefined) gap('body');
      examples(m,slot);
    }
  }

  const params=new Map<string,Dict>();
  for (const list of [group.parameters,op.parameters]) {
    if (list===undefined) continue;
    if (!Array.isArray(list)) { gap('path'); continue; }
    for (const raw of list) {
      if (!more()) break;
      const p=resolve(root,raw);
      if (!record(p) || typeof p.name!=='string' || typeof p.in!=='string') {
        add({at:'parameter',path:'$'},unknown('reference')); continue;
      }
      params.set(p.in+'/'+p.name,p);
    }
  }
  const slots=new Set([...key.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]));
  for (const param of params.values()) {
    if (!more()) break;
    const name=String(param.name);
    if (param.in==='path' && (!slots.delete(name) || param.required!==true)) gap('path');
    if (!['path','query','cookie','header'].includes(String(param.in))) gap('path');
    const place:Place={at:'parameter',path:fieldPath('$',name)};
    if (param.content) content(param,place);
    else examples(param,place);
  }
  if (slots.size) gap('path');
  if ('requestBody' in op) content(op.requestBody,atRequest);
  for (const [status,response] of responses) {
    if (!more()) break;
    content(response,{at:'response',status,path:'$'});
  }
  return result();
}

function blockText(block:Dict):string {
  return Array.isArray(block.content)?block.content.map(v=>record(v) && typeof v.text==='string'?v.text:'').join(''):'';
}

// Импорт пишет заголовок «МЕТОД /путь», подпись запроса с тем же ключом и подпись ответа «200 application/json».
// Для ручной статьи допускаем явное название или идентификатор раздела. Ничего не выводим из порядка примеров.
export function checkArticle(root:Dict,key:string,section:string,doc:unknown,work=budget()):Quality {
  const {add,verify,result,more}=inspection(root,work);
  const nodes=record(doc)?doc.blocks??doc.content:null;
  const blocks=Array.isArray(nodes)?nodes.filter(record):[];
  const [method,path]=key.split(' ');
  const op=own(own(root.paths,path!),method!.toLowerCase());
  if (!record(op)) { add(atRequest,unknown('reference')); return result(); }
  const heads=blocks.map((b,i)=>({b,i})).filter(({b})=>b.type==='heading');
  const exact=heads.filter(({b})=>blockText(b).trim()===section || own(b.attrs,'id')===section);
  const matches=exact.length?exact:heads.filter(({b})=>blockText(b).trim()===key || blockText(b).startsWith(key+' ('));
  if (matches.length>1) { add(atRequest,unknown('ambiguous')); return result(); }
  const head=matches[0];
  if (!head) {
    if (blocks.some(b=>b.type==='codeBlock')) add(atRequest,unknown('ambiguous'));
    return result();
  }
  const headingDepth=Number(own(head.b.attrs,'level')??2);
  for (const block of blocks.slice(head.i+1)) {
    if (block.type==='heading' && Number(own(block.attrs,'level')??2)<=headingDepth) break;
    if (block.type!=='codeBlock') continue;
    if (!more()) break;
    const title=String(own(block.attrs,'title')??'').trim();
    const status=title.match(/^([1-5](?:\d\d|XX)|default)(?:\s+(\S+))?$/);
    if (!status && title!==key) { add(atRequest,unknown('ambiguous')); continue; }
    const code=status?.[1];
    const place:Place=code?{at:'response',status:code,path:'$'}:atRequest;
    const body=resolve(root,code?(own(op.responses,code)??own(op.responses,code[0]+'XX')??own(op.responses,'default')):op.requestBody);
    if (!record(body)) { add(place,unknown('schema')); continue; }
    const types=entries(body.content).filter(([mime])=>json(mime) && (!status?.[2] || status[2]===mime));
    if (types.length!==1) { add(place,unknown('ambiguous')); continue; }
    const [media,obj]=types[0]!;
    if (media.length<=72) place.media=media;
    let sample:unknown;
    try { sample=JSON.parse(blockText(block)); }
    catch { add(place,unknown('json')); continue; }
    verify(place,own(obj,'schema'),sample);
  }
  return result();
}
