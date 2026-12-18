import { inspectOperation, type Quality } from './openapi-quality';
import { budget, pointer } from './schema-example';
import { createHash } from 'node:crypto';
import { OPENAPI_OPERATIONS_MAX } from './transfer/openapi';

export const locales = ['ru','uz','en'] as const;
export const criteria = ['access','steps','outcome','limits','help'] as const;
export const methodCriteria = ['purpose','authorization','parameters','body','success','errors','example'] as const;
export const marks = ['passed','issue','critical','pending'] as const;
export type Mark = typeof marks[number];

export function conclusion(checks: Mark[]): Mark {
  if (checks.includes('critical')) return 'critical';
  if (!checks.length || checks.includes('pending')) return 'pending';
  return checks.includes('issue') ? 'issue' : 'passed';
}

export function requiredLanguages(audience: string, original: string, extra: string[] = []) {
  return locales.filter(l => l === 'ru' || l === original || audience === 'public' ||
    (audience === 'clients' && l === 'uz') || extra.includes(l));
}

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export type Operation = { key: string; hash: string; deprecated: boolean; hasBody:boolean; quality?:Quality };
const record = (obj: unknown): obj is Record<string, unknown> => !!obj && typeof obj === 'object' && !Array.isArray(obj);
const methods = new Set(['get','post','put','delete','patch','head','options','trace']);

// В списке нет значений примеров, заголовков или токенов. Внешние ссылки никогда не загружаются.
export function catalog(spec: unknown, expected: number) {
  const operations: Operation[] = [];
  const work = budget();
  const keys = new Set<string>();
  if (!record(spec) || !record(spec.paths) || typeof spec.openapi !== 'string' || !/^3\.[01]\.\d+$/.test(spec.openapi))
    return { complete:false, operations };
  let valid = !spec.webhooks;
  // У ссылок схемы и у одноимённых полей самих примеров разный смысл.
  type Slot='node'|'names'|'samples'|'sample';
  const maps=new Set(['properties','schemas','responses','headers','parameters','requestBodies','content','paths','$defs','securitySchemes']);
  const stack:[unknown,Slot][] = [[spec,'node']];
  const seen = new Set<object>();
  while (stack.length) {
    const [item,slot]=stack.pop()!;
    if (!record(item) && !Array.isArray(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    if (Array.isArray(item)) {
      for (const v of item) stack.push([v,'node']);
      continue;
    }
    if ((slot==='node'||slot==='sample') && '$ref' in item) {
      const target=pointer(spec,item.$ref);
      if (!record(target) && typeof target!=='boolean') valid=false;
    }
    for (const [field,v] of Object.entries(item)) {
      if (slot==='names'||slot==='samples') stack.push([v,slot==='samples'?'sample':'node']);
      else if (field==='examples') {
        if (!Array.isArray(v)) stack.push([v,'samples']);
      } else if (!['example','enum','const','default'].includes(field) && !(slot==='sample' && field==='value')) {
        stack.push([v,maps.has(field)?'names':'node']);
      }
    }
  }
  const shared = digest([spec.components,spec.security,spec.servers]);
  for (const [path, group] of Object.entries(spec.paths)) {
    if (!record(group) || !/^\/[A-Za-z0-9._~{}%\/-]*$/.test(path) || path.length > 350 || group.$ref) { valid = false; continue; }
    for (const [method, operation] of Object.entries(group)) {
      if (method.startsWith('x-') || ['summary','description','servers','parameters'].includes(method)) continue;
      if (!methods.has(method) || !record(operation) || operation.callbacks) { valid=false; continue; }
      if (!record(operation.responses) || !Object.entries(operation.responses).some(([status,value]) =>
        /^(?:[1-5](?:\d{2}|XX)|default)$/.test(status) && record(value) &&
        (typeof value.$ref==='string' || typeof value.description==='string'))) valid=false;
      const key = method.toUpperCase()+' '+path;
      const normalized = key.replace(/\{[^/{}]+\}/g,'{}');
      if (keys.has(normalized)) { valid=false; continue; }
      keys.add(normalized);
      if (keys.size > OPENAPI_OPERATIONS_MAX) return {complete:false,operations};
      operations.push({key, quality:inspectOperation(spec,group,operation,key,work), hasBody:operation.requestBody!==undefined, hash:digest([shared,group.parameters,group.servers,operation]), deprecated:operation.deprecated===true});
    }
  }
  return { complete:valid && operations.length>0 && operations.length===expected, operations };
}
