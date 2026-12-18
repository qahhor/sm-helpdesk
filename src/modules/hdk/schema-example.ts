// Проверяем ограниченное подмножество схем без компиляции выражений из загруженного файла.
// Неизвестное правило не превращается в положительный результат.
export type Dict = Record<string, unknown>;
export const record = (x: unknown): x is Dict => !!x && typeof x === 'object' && !Array.isArray(x);
export const own = (x: unknown, key: string) => (record(x) || Array.isArray(x)) && Object.hasOwn(x,key)
  ? (x as Dict)[key] : undefined;

export function pointer(root: Dict, ref: unknown): unknown {
  if (ref === '#') return root;
  if (typeof ref !== 'string' || !ref.startsWith('#/') || ref.length > 1024) return undefined;
  let value: unknown = root;
  try {
    for (const key of decodeURIComponent(ref.slice(2)).split('/'))
      value = own(value,key.replaceAll('~1','/').replaceAll('~0','~'));
  } catch { return undefined; }
  return value;
}

export function resolve(root: Dict, input: unknown) {
  let value = input;
  for (let i=0; i<24; i++) {
    if (!record(value) || !Object.hasOwn(value,'$ref')) return value;
    value = pointer(root,value.$ref);
  }
  return undefined;
}

export const fieldPath = (base: string, key: string) => base.length > 150 ? base :
  base + (/^[\p{L}_][\p{L}\p{N}_.-]{0,47}$/u.test(key) ? '.'+key : '.*');

const types = ['null','object','array','number','integer','string','boolean'] as const;
type ValueType = typeof types[number];
type ProblemCode = 'type'|'enum'|'required'|'extra'|'access'|'range'|'length'|'size'|'format'|
  'choice'|'forbidden'|'unsupported'|'reference'|'limit'|'schema'|'json'|'ambiguous'|'external'|'unique';
export type Finding = {code:ProblemCode; path:string; expected?:ValueType; actual?:ValueType};
export const uncertain = (code:ProblemCode) => ['unsupported','reference','limit','schema','ambiguous','external'].includes(code);
const known = new Set(('title description summary deprecated readOnly writeOnly default example examples xml externalDocs discriminator '+
  '$id $schema $comment $defs $ref type nullable properties required additionalProperties items minItems maxItems uniqueItems '+
  'minProperties maxProperties minLength maxLength format minimum maximum exclusiveMinimum exclusiveMaximum multipleOf '+
  'allOf anyOf oneOf not enum const').split(' '));
const isType = (type:unknown):type is ValueType => types.some(t=>t===type);

function matches(type:ValueType, x:unknown) {
  if (type==='null') return x===null;
  if (type==='object') return record(x);
  if (type==='array') return Array.isArray(x);
  if (type==='integer') return Number.isInteger(x);
  return typeof x===type;
}

function formatOK(format:unknown, value:string):boolean|undefined {
  switch (format) {
    case 'uuid': return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
    case 'email': return /^[^@\s]+@[^@\s]+$/.test(value);
    case 'date': return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value+'T');
    case 'date-time': return /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value) &&
      Number.isFinite(Date.parse(value)) && formatOK('date',value.slice(0,10));
    case 'uri': return URL.canParse(value) && !/\s/.test(value);
    case 'byte': return /^(?:[a-z0-9+/]{4})*(?:[a-z0-9+/]{2}==|[a-z0-9+/]{3}=)?$/i.test(value);
    case 'password': return true;
    default: return undefined;
  }
}

// Общий бюджет на все методы ограничивает также повторное использование одного большого компонента.
export type Budget = { left:number };
export const budget = ():Budget => ({left:200_000});
const exhausted = Symbol('limit');

export function checkValue(root:Dict, schema:unknown, value:unknown, input:boolean, path:string, work:Budget): Finding[] {
  const modern = String(root.openapi).startsWith('3.1.');
  const spend = (cost=1) => { if ((work.left-=cost)<0) throw exhausted; };
  function equal(a:unknown,b:unknown,depth=0):boolean {
    spend();
    if (depth>40) throw exhausted;
    if (a===b) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length===b.length && a.every((v,i)=>equal(v,b[i],depth+1));
    if (!record(a) || !record(b)) return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && equal(a[k],b[k],depth+1));
  }

  function walk(raw:unknown,x:unknown,where:string,depth:number):Finding[] {
    spend();
    const found:Finding[]=[];
    const issue=(code:ProblemCode,at=where) => { found.push({code,path:at}); };
    const child=(s:unknown,v=x,p=where) => walk(s,v,p,depth+1);
    if (depth>32) return [{code:'limit',path:where}];
    if (modern && typeof raw==='boolean') return raw?[]:[{code:'forbidden',path:where}];
    if (!record(raw)) return [{code:'schema',path:where}];
    const s=raw;
    if (Object.hasOwn(s,'$ref')) {
      const target=pointer(root,s.$ref);
      if (target===undefined) return [{code:'reference',path:where}];
      found.push(...child(target));
      if (!modern) return found;
    }
    const keys=Object.keys(s);
    spend(keys.length);
    if (keys.some(k=>!known.has(k) && !k.startsWith('x-')) || s.$schema!==undefined ||
        (!modern && 'const' in s) || (modern && s.nullable===true)) issue('unsupported');
    if (input?s.readOnly===true:s.writeOnly===true) issue('access');
    if (s.type!==undefined) {
      const list=modern && Array.isArray(s.type)?s.type:[s.type];
      if (!list.length || !list.every(isType)) issue('schema');
      else if (!(x===null && !modern && s.nullable===true) && !list.some(t=>matches(t,x))) {
        const actual=types.find(t=>matches(t,x));
        found.push({code:'type',path:where,...(list.length===1?{expected:list[0]!}:{}),...(actual?{actual}:{})});
        return found;
      }
    }
    if (Array.isArray(s.enum)) {
      if (!s.enum.some(v=>equal(v,x))) issue('enum');
    } else if (s.enum!==undefined) issue('schema');
    if (modern && 'const' in s && !equal(s.const,x)) issue('enum');
    for (const keyword of ['allOf','anyOf','oneOf','not']) {
      if (!(keyword in s)) continue;
      const parts=keyword==='not'?[s.not]:s[keyword];
      if (!Array.isArray(parts) || !parts.length || parts.length>32) { issue('unsupported'); continue; }
      const branches=parts.map(v=>child(v));
      if (keyword==='allOf') {
        for (const branch of branches) if (found.length<13) found.push(...branch.slice(0,13));
        continue;
      }
      const passed=branches.filter(b=>!b.length).length;
      const unknown=branches.some(b=>b.length && b.every(f=>uncertain(f.code)));
      if (keyword==='anyOf' && passed) continue;
      if (keyword==='oneOf' && passed>1) issue('choice');
      else if (keyword==='not' && passed) issue('forbidden');
      else if (unknown) issue('unsupported');
      else if (keyword!=='not' && !passed) issue('choice');
    }
    function size(n:number,low:string,high:string,code:ProblemCode) {
      const min=s[low], max=s[high];
      if ((min!==undefined && (!Number.isInteger(min) || Number(min)<0)) ||
          (max!==undefined && (!Number.isInteger(max) || Number(max)<0))) issue('schema');
      else if ((typeof min==='number' && n<min) || (typeof max==='number' && n>max)) issue(code);
    }
    if (typeof x==='string') {
      spend(Math.ceil(x.length/32));
      size(Array.from(x).length,'minLength','maxLength','length');
      if (s.format!==undefined) {
        const ok=formatOK(s.format,x);
        if (!ok) issue(ok===undefined?'unsupported':'format');
      }
    }
    if (typeof x==='number') {
      if (!Number.isFinite(x) || (Number.isInteger(x) && !Number.isSafeInteger(x))) issue('unsupported');
      const lower=s.minimum, upper=s.maximum, lt=s.exclusiveMaximum, gt=s.exclusiveMinimum;
      if ((lower!==undefined && typeof lower!=='number') || (upper!==undefined && typeof upper!=='number') ||
          [lt,gt].some(bound=>bound!==undefined && typeof bound!==(modern?'number':'boolean'))) issue('schema');
      if ((typeof lower==='number' && (x<lower || (!modern && gt===true && x===lower))) ||
          (typeof upper==='number' && (x>upper || (!modern && lt===true && x===upper))) ||
          (modern && ((typeof gt==='number' && x<=gt) || (typeof lt==='number' && x>=lt)))) issue('range');
      if (typeof s.multipleOf==='number' && s.multipleOf>0) {
        const ratio=x/s.multipleOf;
        if (Math.abs(ratio-Math.round(ratio))>Number.EPSILON*Math.max(1,Math.abs(ratio))) issue('range');
      } else if (s.multipleOf!==undefined) issue('schema');
      if (s.format==='int32' && (!Number.isInteger(x) || x < -2147483648 || x > 2147483647)) issue('format');
      if (s.format==='int64' && !Number.isInteger(x)) issue('format');
      if (s.format!==undefined && !['int32','int64','float','double'].includes(String(s.format))) issue('unsupported');
    }
    if (Array.isArray(x)) {
      size(x.length,'minItems','maxItems','size');
      if (s.uniqueItems===true && x.some((a,i)=>x.slice(0,i).some(b=>equal(a,b)))) issue('unique');
      if (s.items!==undefined) for (let i=0; i<x.length && found.length<13; i++)
        found.push(...child(s.items,x[i],where+'['+i+']'));
      else if (!modern && s.type==='array') issue('schema');
    }
    if (record(x)) {
      const names=Object.keys(x);
      spend(names.length);
      size(names.length,'minProperties','maxProperties','size');
      if (s.properties!==undefined && !record(s.properties)) issue('schema');
      if (Array.isArray(s.required)) {
        for (const k of s.required) {
          if (found.length>=13) break;
          spend();
          if (typeof k!=='string') { issue('schema'); break; }
          const field=resolve(root,own(s.properties,k));
          if (record(field) && (input?field.readOnly===true:field.writeOnly===true)) continue;
          if (!Object.hasOwn(x,k)) issue('required',fieldPath(where,k));
        }
      } else if (s.required!==undefined) issue('schema');
      for (const key of names) {
        if (found.length>=13) break;
        const prop=own(s.properties,key);
        // Ключи из пользовательского примера не должны попадать в отчёт.
        if (prop!==undefined) found.push(...child(prop,x[key],fieldPath(where,key)));
        else if (s.additionalProperties===false && !s.patternProperties) issue('extra');
        else if (record(s.additionalProperties)) found.push(...child(s.additionalProperties,x[key],where+'.*'));
        else if (s.additionalProperties!==undefined && typeof s.additionalProperties!=='boolean') issue('schema');
      }
    }
    return found.slice(0,13);
  }
  try { return walk(schema,value,path,0); }
  catch (e) {
    if (e!==exhausted) throw e;
    return [{code:'limit',path}];
  }
}
