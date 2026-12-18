import { digest, type Operation } from './review-policy';
import { own, pointer, record, resolve, type Dict } from './schema-example';

const bounds = ['minimum','maximum','minItems','maxItems','minLength','maxLength','minProperties','maxProperties'] as const;
type Bound=typeof bounds[number];
type Field={
  input:boolean; location:string; path:string; required:boolean; types:string[];
  values?:string[]; limits:Partial<Record<Bound,number>>; closed:boolean;
};
type Profile={effective:string; shape:string; other:string; operationId?:string; auth:string; access:string[][]; limited:boolean; fields:Field[]};
export type Profiles=Record<string,Profile>;
type Contract={operations:Operation[];profiles:Profiles|null};
type Risk='breaking'|'review'|'compatible'|'docs';
export type Reason={code:string; risk:Risk; location?:string; path?:string; before?:string; after?:string; bound?:Bound};
export type Difference={key:string; oldKey?:string; change:'added'|'removed'|'changed'; risk:Risk; reasons:Reason[]};

const notes=new Set(['summary','description','example','examples','title','externalDocs','tags']);
const maps=new Set(['properties','responses','content','headers','schemas','securitySchemes','examples','$defs','links','encoding']);
const types=['integer','number','string','boolean','array','object','null'];

// Вычисляем два отпечатка, с пояснениями и без них. Учитываем только достижимые
// зависимости. Имена свойств вроде description и example остаются частью схемы.
export function buildProfiles(root:Dict, operations:Operation[]): Profiles {
  const result:Profiles={};
  let nodes=120000, bytes=8000000, remaining=10000;
  for(const {key} of operations) {
    let limited=false, local=12000;
    const stop=()=>{ limited=true; return null; };
    const spent=()=>nodes<=0||local<=0||bytes<=0;
    const refs=new Set<string>();
    const other:unknown[]=[];
    const manual=new Set(['pattern','format','oneOf','anyOf','allOf','not','discriminator','exclusiveMinimum',
      'exclusiveMaximum','multipleOf','uniqueItems','if','then','else','prefixItems','style','explode','encoding',
      'headers','servers','default','unevaluatedProperties','patternProperties','dependentRequired','operationId']);
    function canonical(value:unknown, shape:boolean, slot=''):unknown {
      if(--nodes<0||--local<0||bytes<=0) return stop();
      if(typeof value==='string') {bytes-=value.length; return value;}
      if(Array.isArray(value)) {
        const list:unknown[]=[];
        for(const item of value) {
          if(spent()) return stop();
          list.push(canonical(item,shape,slot==='literal'?'literal':''));
        }
        return ['required','enum','type','security'].includes(slot)?list.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))):list;
      }
      if(!record(value)) return value;
      const entries:[string,unknown][]=[];
      for(const name of Object.keys(value).sort()) {
        bytes-=name.length;
        if(spent()) return stop();
        const node=slot!=='literal'&&!maps.has(slot);
        if(node && shape && notes.has(name))continue;
        const item=value[name];
        if(node && name==='$ref' && typeof item==='string') {
          if(refs.has(item)||refs.size>=24) return stop();
          refs.add(item);
          const target=pointer(root,item);
          if(target===undefined) return stop();
          entries.push([name,canonical(target,shape)]);
          refs.delete(item);
        } else {
          const literal=slot==='literal'||(node&&['enum','const','default','value','example','security'].includes(name));
          const field=canonical(item,shape,literal?'literal':node?name:'');
          if(shape&&node&&(manual.has(name)||(name==='additionalProperties'&&record(item))))other.push([name,field]);
          entries.push([name,field]);
        }
      }
      return Object.fromEntries(entries);
    }
    const [method,path]=key.split(' ') as [string,string];
    const group=own(root.paths,path) as Dict;
    const op=own(group,method.toLowerCase()) as Dict;
    const security=op.security??root.security??[];
    const schemes=own(root.components,'securitySchemes');
    const requirements:unknown[]=[];
    const access:string[][]=[];
    if(!Array.isArray(security)) stop();
    else for(const option of security){
      if(spent()||!record(option)){stop();break;}
      const grants:string[]=[];
      for(const name of Object.keys(option).sort()){
        if(spent()){stop();break;}
        const scopes=option[name];
        if(!Array.isArray(scopes)||scopes.length>100||!scopes.every(s=>typeof s==='string')){stop();break;}
        const scheme=digest(name);
        grants.push(scheme,...scopes.map(scope=>digest([scheme,scope])));
        requirements.push([scheme,canonical(own(schemes,name),true)]);
      }
      access.push(grants.sort());
    }
    const params=new Map<string,Dict>();
    for(const list of [group.parameters,op.parameters]) {
      if(list===undefined) continue;
      if(!Array.isArray(list)){stop();continue;}
      for(const p of list) {
        if(--nodes<0||--local<0){stop();break;}
        const param=resolve(root,p);
        if(!record(param)||typeof param.name!=='string'||typeof param.in!=='string'){stop();continue;}
        params.set(param.in+' '+(param.in==='header'?param.name.toLowerCase():param.name),param);
      }
    }
    const effectiveOp={...op,security,servers:op.servers??group.servers??root.servers,
      parameters:[...params.keys()].sort().map(name=>params.get(name))};
    const effective=digest(canonical(effectiveOp,false));
    const shape=digest(canonical(effectiveOp,true));
    const fields:Field[]=[];
    const add=(input:boolean,location:string,path:string,raw:unknown,required:boolean,depth=0):void=>{
      if(depth>16||fields.length>=300||--remaining<0||spent()||path.length>190||location.length>120){stop();return;}
      const s=resolve(root,raw);
      if(!record(s)){stop();return;}
      if(input?s.readOnly===true:s.writeOnly===true)return;
      if(record(raw)&&raw.$ref&&Object.keys(raw).some(k=>k!=='$ref'&&!notes.has(k)))stop();
      const list=Array.isArray(s.type)?s.type:s.type===undefined?[]:[s.type];
      if(list.some(t=>!types.includes(t))) stop();
      const accepted=types.filter(t=>list.includes(t)||(t==='null'&&s.nullable===true&&list.length));
      const options=Array.isArray(s.enum)?s.enum:Object.hasOwn(s,'const')?[s.const]:undefined;
      if(options&&options.length>128)stop();
      const values=options?.slice(0,128).map(v=>digest(canonical(v,true,'literal'))).sort();
      const limits:Field['limits']={};
      for(const b of bounds)if(typeof s[b]==='number')limits[b]=s[b];
      fields.push({input,location,path,required,types:accepted,values,limits,closed:s.additionalProperties===false});
      if(record(s.properties)) for(const [name,sub] of Object.entries(s.properties)){
        if(limited)break;
        if(!/^[\p{L}\p{N}_-]{1,64}$/u.test(name)){stop();break;}
        add(input,location,path+'.'+name,sub,Array.isArray(s.required)&&s.required.includes(name),depth+1);
      }
      if(s.items!==undefined&&!limited)add(input,location,path+'[]',s.items,false,depth+1);
    };
    function content(input:boolean,label:string,body:unknown,required:boolean) {
      if(!record(body)){stop();return;}
      if(!record(body.content)||!Object.keys(body.content).length) {
        if(input)stop();
        add(input,label,'$',{},required);
        return;
      }
      for(const [mime,media] of Object.entries(body.content)){
        if(limited)break;
        if(!/^[\w.+*-]+\/[\w.+*-]+$/.test(mime)){stop();break;}
        add(input,label+' '+mime,'$',own(media,'schema')??{},required);
      }
    }
    if(!limited) {
      for(const p of params.values()) {
        if(!['path','query','header','cookie'].includes(String(p.in))||!/^[\w.-]{1,80}$/.test(String(p.name))){stop();break;}
        add(true,String(p.in),p.in==='header'?String(p.name).toLowerCase():String(p.name),p.schema,p.in==='path'||p.required===true);
      }
      const body=resolve(root,op.requestBody);
      if(body!==undefined)content(true,'request',body,own(body,'required')===true);
      if(record(op.responses))for(const [status,response] of Object.entries(op.responses)){
        if(!/^(?:[1-5](?:\d\d|XX)|default)$/.test(status)){stop();continue;}
        content(false,status,resolve(root,response),true);
      }
    }
    if(!access.length)access.push([]);
    const operationId=typeof op.operationId==='string'&&op.operationId?digest(op.operationId):undefined;
    result[key]={effective,shape,other:digest(other),operationId,auth:digest([requirements,access]),access,limited,fields};
  }
  return result;
}

const normalized=(key:string)=>key.replace(/\{[^/{}]+\}/g,'{}');
const fieldKey=(f:Field)=>JSON.stringify([f.input,f.location,f.path]);
const risks:Risk[]=['breaking','review','compatible','docs'];
const severity=(reasons:Reason[])=>risks.find(r=>reasons.some(item=>item.risk===r))!;
const expands=(a:string[],b:string[])=>!a.length ? b.length>0 : b.length>0&&a.some(v=>!b.includes(v));
const expanded=(f:Field)=>f.types.includes('number')?[...f.types,'integer']:f.types;

function compareFields(left:Field[],right:Field[]):Reason[] {
  const prev=new Map(left.map(f=>[fieldKey(f),f])), next=new Map(right.map(f=>[fieldKey(f),f]));
  const changes:Reason[]=[];
  for(const key of new Set([...prev.keys(),...next.keys()])) {
    const a=prev.get(key), b=next.get(key);
    const {input,location,path}=a??b!;
    const note=(code:string,risk:Risk,before?:string,after?:string,bound?:Bound)=>{
      changes.push({code,risk,location,path,before,after,bound});
    };
    if(!a||!b) {
      // Исчезнувший контейнер показываем один раз, без повторения всех его полей.
      const parent=path.endsWith('[]')?path.slice(0,-2):path.includes('.')?path.slice(0,path.lastIndexOf('.')):null;
      if(parent&&!(a?next:prev).has(fieldKey({...a??b!,path:parent}))) continue;
      if(!b) {
        if(input)note(path==='$'?'bodyRemoved':'inputRemoved','breaking');
        else note(path==='$'?'responseRemoved':'outputRemoved','breaking');
      } else if(input&&b.required&&!(path==='$'&&left.some(f=>f.input&&f.path==='$'&&f.required))) {
        note('inputRequired','breaking');
      } else if(!input&&path==='$')note('responseAdded','review');
      else note('fieldAdded','compatible');
      continue;
    }
    if(a.required!==b.required) {
      if(input?b.required:!b.required) note(input?'inputRequired':'outputOptional','breaking');
      else note(input?'inputOptional':'outputRequired','compatible');
    }
    // Старый клиент отправляет всё, что разрешалось раньше, и читает только известные ответы.
    const [from,to]=input?[a,b]:[b,a];
    if(a.types.join()!==b.types.join())note('type',expands(expanded(from),expanded(to))?'breaking':'compatible',
      a.types.join(' | '),b.types.join(' | '));
    if(a.values?.join()!==b.values?.join())note('enum',expands(from.values??[],to.values??[])?'breaking':'compatible',
      a.values?.length.toString(),b.values?.length.toString());
    for(const bound of bounds) {
      const x=from.limits[bound],y=to.limits[bound];
      if(x===y)continue;
      const stricter=y!==undefined&&(x===undefined||(bound.startsWith('min')?y>x:y<x));
      note('range',stricter?'breaking':'compatible',a.limits[bound]?.toString(),b.limits[bound]?.toString(),bound);
    }
    if(a.closed!==b.closed)note('additional',to.closed?'breaking':'compatible');
  }
  return changes;
}

export function compareContracts(before:Contract,after:Contract):Difference[] {
  const prior=new Map(before.operations.map(o=>[normalized(o.key),o]));
  const rows:Difference[]=[];
  const uniqueIds=(contract:Contract)=>{
    const index=new Map<string,Operation|null>();
    for(const op of contract.operations){
      const id=contract.profiles?.[op.key]?.operationId;
      if(id)index.set(id,index.has(id)?null:op);
    }
    return index;
  };
  const earlier=uniqueIds(before),later=uniqueIds(after);
  const retained=new Set(after.operations.map(o=>normalized(o.key)));
  for(const op of after.operations) {
    const key=op.key,b=after.profiles?.[key],id=b?.operationId;
    const moved=id&&later.get(id)?earlier.get(id):undefined;
    const old=prior.get(normalized(key))??(moved&&!retained.has(normalized(moved.key))?moved:undefined);
    if(old)prior.delete(normalized(old.key));
    if(!old) {
      const reasons:Reason[]=[{code:'added',risk:'compatible'}];
      if(!b||b.limited)reasons.push({code:'limited',risk:'review'});
      rows.push({key,change:'added',risk:severity(reasons),reasons});
      continue;
    }
    const a=before.profiles?.[old.key];
    const reasons:Reason[]=[];
    if(old.key!==key)reasons.push({code:'path',risk:'breaking',before:old.key,after:key});
    if(!a||!b||a.limited||b.limited)reasons.push({code:'limited',risk:'review'});
    if(a&&b) {
      if(a.auth!==b.auth) {
        const restricted=a.access.some(prev=>!b.access.some(next=>next.every(g=>prev.includes(g))));
        reasons.push({code:'auth',risk:restricted&&!a.limited&&!b.limited?'breaking':'review'});
      }
      if(!old.deprecated&&op.deprecated)reasons.push({code:'deprecated',risk:'review'});
      if(a.shape!==b.shape) {
        if(!a.limited&&!b.limited)reasons.push(...compareFields(a.fields,b.fields));
        if(a.other!==b.other||!reasons.length)reasons.push({code:'other',risk:'review'});
      } else if(a.effective!==b.effective)reasons.push({code:'docs',risk:'docs'});
    }
    if(reasons.length)rows.push({key,oldKey:old.key,change:'changed',risk:severity(reasons),reasons});
  }
  for(const {key} of prior.values())rows.push({key,oldKey:key,change:'removed',risk:'breaking',reasons:[{code:'removed',risk:'breaking'}]});
  return rows.sort((a,b)=>risks.indexOf(a.risk)-risks.indexOf(b.risk)||a.key.localeCompare(b.key));
}
