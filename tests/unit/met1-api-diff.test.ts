import { expect, test } from 'vitest';
import { catalog } from '@/modules/hdk/review-policy';
import { buildProfiles, compareContracts } from '@/modules/hdk/api-diff';

function contract(paths:Record<string,unknown>,components:Record<string,unknown>={},security:unknown[]=[]) {
  const root={openapi:'3.1.0',paths,components,security};
  const operations=catalog(root,Object.keys(paths).length).operations;
  return {operations,profiles:buildProfiles(root,operations)};
}
const json=(schema:unknown)=>({content:{'application/json':{schema}}});
const api=(input:unknown,output:unknown,extra:Record<string,unknown>={})=>({post:{
  requestBody:json(input),responses:{200:{description:'OK',...json(output)}},...extra,
}});
const fields=(qty:unknown,required=true)=>({type:'object',properties:{qty},required:required?['qty']:[]});
const text={type:'string'},int={type:'integer'};
const one=(a:unknown)=>contract({'/orders':a});
const diff=(a:unknown,b:unknown)=>compareContracts(one(a),one(b))[0]!;

test('MET1. Для входа опасно сужение, для выхода расширение. Учитывается обязательность',()=>{
  const a=api(fields({type:'number'},false),fields(int));
  const b=api(fields(int),fields({type:'number'},false));
  const row=diff(a,b);
  expect(row.risk).toBe('breaking');
  expect(row.reasons.map(r=>r.code)).toEqual(expect.arrayContaining(['inputRequired','outputOptional','type']));
  expect(diff(b,a).risk).not.toBe('breaking');
  expect(diff(api(fields(int),fields(text)),api(fields(int),{type:'object'})).reasons).toContainEqual(
    expect.objectContaining({code:'outputRemoved',path:'$.qty',location:'200 application/json'}));
});

test('MET1. Только достижимые компоненты. Примеры, адреса и значения перечислений не копируются',()=>{
  const paths={'/a':api({$ref:'#/components/schemas/Order'},text),'/b':api(text,int)};
  const base=contract(paths,{schemas:{Order:fields(int)}});
  const next=contract(paths,{schemas:{Order:fields({type:'string',example:'secret1',enum:['secret2']})}});
  expect(JSON.stringify(next.profiles)).not.toMatch(/secret1|secret2/);
  expect(compareContracts(base,next).map(i=>i.key)).toEqual(['POST /a']);
  const same=contract(paths,{schemas:{Unused:text,Order:fields(int)}});
  expect(compareContracts(base,same)).toHaveLength(0);
});

test('MET1. Перечисления, пределы, доступ и параметры пути проверяются со стороны интегратора',()=>{
  const a={type:'string',enum:['a','b']},b={type:'string',enum:['b']};
  expect(diff(api(a,b),api(b,a)).risk).toBe('breaking');
  expect(diff(api(b,a),api(a,b)).risk).not.toBe('breaking');
  expect(diff(api(int,int),api({...int,minimum:2},int)).risk).toBe('breaking');
  expect(diff(api(int,int),api(int,int,{security:[{oauth:['read']}]})).risk).toBe('breaking');
  const param={in:'query',name:'region',required:true,schema:text};
  expect(diff(api(int,int),api(int,int,{parameters:[param]})).risk).toBe('breaking');
  const rows=compareContracts(contract({'/a/{id}':api(int,int)}),contract({'/a/{sku}':api(int,int)}));
  expect(rows).toHaveLength(1);
  expect(rows[0]?.reasons.map(r=>r.code)).toContain('path');
});

test('MET1. Удаление метода, кода ответа, смена описания и порядка полей',()=>{
  expect(compareContracts(contract({'/a':api(text,int)}),contract({'/b':api(text,int)})).map(r=>r.change).sort()).toEqual(['added','removed']);
  const result=diff(api(text,int),api(text,int,{responses:{201:{description:'OK'}}}));
  expect(result.reasons.map(i=>i.code)).toContain('responseRemoved');
  expect(diff(api(text,int),api(text,int,{summary:'Новое описание'})).risk).toBe('docs');
  expect(compareContracts(one(api({type:'integer',minimum:2},int)),one(api({minimum:2,type:'integer'},int)))).toHaveLength(0);
  const old=one(api(int,text));
  expect(compareContracts({...old,profiles:null},one(api(int,int)))[0]?.risk).toBe('review');
});

test('MET1. Рекурсия и неизвестные правила не дают ложного заключения',()=>{
  const ref={$ref:'#/components/schemas/Node'};
  const cyclic=contract({'/a':api(ref,text)},{schemas:{Node:{type:'object',properties:{next:ref}}}});
  expect(compareContracts(cyclic,cyclic)[0]?.risk).toBe('review');
  expect(diff(api(text,int),api({...text,pattern:'^A'},int)).risk).toBe('review');
  const both=diff(api(text,int),api({...text,pattern:'^A'},int,{parameters:[{name:'sort',in:'query',schema:text}]}));
  expect(both.risk).toBe('review');
});

test('MET1. Смена адреса при уникальном operationId, наследование параметров и смена правил доступа',()=>{
  const shared={name:'q',in:'query',schema:text};
  const old={...api(text,int,{operationId:'search'}),parameters:[shared]};
  const next={...old,parameters:[{...shared,required:true}]};
  const moves=compareContracts(contract({'/a':old}),contract({'/b':next}));
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({key:'POST /b',oldKey:'POST /a',risk:'breaking'});
  expect(moves[0]?.reasons.map(r=>r.code)).toContain('inputRequired');
  expect(diff(api(text,int,{security:[{oauth:['read']}]}),api(text,int,{security:[{oauth:['read','write']}]})).risk).toBe('breaking');
  expect(compareContracts(contract({'/a':{...old,post:{...old.post,parameters:[shared]}}}),
    contract({'/a':{...next,post:{...old.post,parameters:[shared]}}}))).toHaveLength(0);
});

test('MET1. Параметры, схемы и тела по ссылке, nullable, массивы и границы по направлениям',()=>{
  const batch=(v:unknown)=>({type:'array',items:fields(v)});
  const a=batch({type:['string','null'],maxLength:16}),b=batch({type:'string',maxLength:4});
  const changes=diff(api(a,b),api(b,a));
  expect(changes.reasons.filter(r=>r.risk==='breaking'&&r.path==='$[].qty')).toHaveLength(4);
  expect(diff(api(b,a),api(a,b)).risk).toBe('compatible');
  const path={'/p':{post:{requestBody:{$ref:'#/components/requestBodies/A'},
    responses:{200:{$ref:'#/components/responses/B'}}}}};
  const make=(body:unknown,response:unknown)=>contract(path,{requestBodies:{A:json(body)},responses:{B:json(response)}});
  expect(compareContracts(make(a,b),make(b,a))[0]?.risk).toBe('breaking');
  expect(diff(api({...text,nullable:true},text),api(text,text)).risk).toBe('breaking');
  expect(diff(api(text,int),api(text,int,{deprecated:true})).reasons[0]?.code).toBe('deprecated');
});

test('MET1. Общее правило авторизации не меняет методы с собственными требованиями',()=>{
  const paths={'/public':api(text,int,{security:[]}),'/admin':api(text,int)};
  const old=contract(paths),next=contract(paths,{securitySchemes:{key:{type:'apiKey',in:'header',name:'sensitive-header'}}},[{key:[]}]);
  expect(compareContracts(old,next).map(r=>r.key)).toEqual(['POST /admin']);
  expect(JSON.stringify(next.profiles)).not.toContain('sensitive-header');
});
