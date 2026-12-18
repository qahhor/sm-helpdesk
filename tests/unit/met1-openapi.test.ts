import { expect, test } from 'vitest';
import { catalog } from '@/modules/hdk/review-policy';
import { checkArticle, inspectOperation } from '@/modules/hdk/openapi-quality';

const line = { type:'object', required:['sku','qty'], additionalProperties:false,
  properties:{sku:{type:'string',minLength:2},qty:{type:'integer',minimum:1}} };
const order = { type:'object', required:['id','items'], properties:{
  id:{type:'integer',readOnly:true}, items:{type:'array',minItems:1,items:{$ref:'#/components/schemas/Line'}} } };
const components = {schemas:{Line:line,Order:order},examples:{Good:{value:{items:[{sku:'AA',qty:2}]}}}};
const schema = {$ref:'#/components/schemas/Order'};
const response = {description:'Created',content:{'application/json':{schema,example:{id:1,items:[{sku:'AA',qty:2}]}}}};
const op = {requestBody:{content:{'application/json':{schema,examples:{a:{$ref:'#/components/examples/Good'},
  sensitiveTitle:{value:{items:[{qty:'secretValue',secretKey:true}]}}}}}},responses:{201:response,400:{description:'Error'}}};
const spec = {openapi:'3.1.0',components,paths:{'/orders':{post:op}}};

test('MET1. Вход и выход, локальные ссылки и несколько примеров без сохранения значений',()=>{
  const data=catalog(spec,1);
  expect(data.complete).toBe(true);
  const quality=data.operations[0]!.quality!;
  expect(quality).toMatchObject({state:'invalid',passed:2,failed:1,unknown:0});
  expect(quality.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({at:'request',path:'$.items[0].sku',code:'required'}),
    expect.objectContaining({path:'$.items[0].qty',code:'type',expected:'integer',actual:'string'}),
    expect.objectContaining({path:'$.items[0]',code:'extra'}),
  ]));
  expect(JSON.stringify(data)).not.toMatch(/secretValue|secretKey|sensitiveTitle/);
});

function run(schema:unknown,value:unknown,openapi='3.1.0'){
  const op={responses:{200:{description:'OK',content:{'application/json':{schema,example:value}}}}};
  return inspectOperation({...spec,openapi},{},op,'GET /items');
}

test('MET1. null, перечисления, ограничения, варианты и обязательные поля направления',()=>{
  expect(run({type:'string',nullable:true},null,'3.0.3').state).toBe('valid');
  expect(run({type:['string','null']},null).state).toBe('valid');
  expect(run({type:'string',enum:['a']},'b').state).toBe('invalid');
  expect(run({type:'integer',exclusiveMinimum:2},2).state).toBe('invalid');
  expect(run({type:'integer',minimum:2,exclusiveMinimum:true},2,'3.0.3').state).toBe('invalid');
  expect(run({type:'string',format:'date'},'2025-02-29').state).toBe('invalid');
  expect(run({oneOf:[{type:'integer'},{type:'number'}]},3).state).toBe('invalid');
  expect(run({anyOf:[{type:'boolean'},{type:'integer'}]},3).state).toBe('valid');
  expect(run({allOf:[{type:'number'},{minimum:4}]},3).state).toBe('invalid');
  expect(run({type:'object',required:['password'],properties:{password:{writeOnly:true}}},{}).state).toBe('valid');
  expect(run({type:'object',properties:{password:{writeOnly:true}}},{password:'abc'}).state).toBe('invalid');
  expect(run(schema,{items:[{sku:'AA',qty:1}]}).issues[0]).toMatchObject({at:'response',status:'200',code:'required',path:'$.id'});
});

test('MET1. Пример параметра операции заменяет общий. Нет примера, нет схемы и внешняя ссылка различимы',()=>{
  const param={name:'id',in:'path',required:true,schema:{type:'integer'},example:1};
  const responses={204:{description:'OK'}};
  const result=inspectOperation(spec,{parameters:[param]},{responses,parameters:[{...param,example:'bad'}]},'GET /items/{id}');
  expect(result.failed).toBe(1);
  expect(result.issues[0]).toMatchObject({at:'parameter',code:'type',path:'$.id'});
  expect(inspectOperation(spec,{}, {responses},'GET /items').state).toBe('missing');
  expect(run(undefined,{}).state).toBe('partial');
  expect(run({$ref:'https://invalid.local'},{}).state).toBe('partial');
  expect(run({pattern:'(a+)+$'},'aaa').state).toBe('partial');
  expect(run({type:'string',format:'proprietary'},'abc').state).toBe('partial');
  expect(inspectOperation(spec,{}, {responses:{200:{description:'OK',content:{'application/json':{schema:{type:'integer',examples:[2,3]}}}}}},'GET /x').passed).toBe(2);
});

test('MET1. Рекурсивные схемы и объём диагностики ограничены',()=>{
  const loop={$ref:'#/components/schemas/Loop'};
  const rec={...spec,components:{schemas:{Loop:loop}}};
  expect(inspectOperation(rec,{},op,'POST /orders').state).toBe('partial');
  const self={responses:{200:{description:'OK',content:{'application/json':{schema:loop,example:{}}}}}};
  expect(inspectOperation(rec,{},self,'GET /x').state).toBe('partial');
  const many=run({type:'array',items:{type:'integer'}},Array(500).fill('bad'));
  expect(many.failed).toBe(1);
  expect(many.issues.length).toBeLessThanOrEqual(12);
  expect(many.truncated).toBe(true);
});

test('MET1. Распознаются кодовые блоки нужного раздела публикации, без угадывания соседней операции',()=>{
  const heading=(text:string)=>({type:'heading',attrs:{level:2},content:[{type:'text',text}]});
  const code=(title:string,text:string)=>({type:'codeBlock',attrs:{language:'json',title},content:[{type:'text',text}]});
  const doc={version:1,blocks:[heading('POST /orders'),code('POST /orders','{"items":[{"sku":"AA","qty":1}]}'),
    code('201 application/json','{"id":1,"items":[]}'),heading('GET /orders'),code('201 application/json','private')]};
  const diff=checkArticle(spec,'POST /orders','Создание',doc);
  expect(diff).toMatchObject({passed:1,failed:1,state:'invalid'});
  expect(diff.issues[0]).toMatchObject({at:'response',path:'$.items',status:'201'});
  const bad=checkArticle(spec,'POST /orders','Заказ',{content:[heading('Заказ'),code('POST /orders','private')]});
  expect(bad.issues[0]?.code).toBe('json');
  expect(JSON.stringify(bad)).not.toContain('private');
  expect(checkArticle(spec,'POST /orders','Заказ',{content:[heading('Заказ'),code('','{}')]}).state).toBe('partial');
});

test('MET1. Вложенные подсказки проверяются, даже когда нет примера тела целиком',()=>{
  const field={type:'integer',example:'secret'};
  const item={type:'object',properties:{count:field}};
  const schema={type:'object',properties:{addresses:{type:'array',items:item}}};
  const get={responses:{200:{description:'OK',content:{'application/json':{schema}}}}};
  const q=inspectOperation(spec,{},get,'GET /x');
  expect(q.missing).toBe(1);
  expect(q.issues[0]).toMatchObject({code:'type',expected:'integer',path:'$.addresses[*].count'});
  expect(JSON.stringify(q)).not.toContain('secret');
  const ref={$ref:'#/components/schemas/Node'};
  const tree={...spec,components:{schemas:{Node:{type:'object',properties:{child:ref}}}}};
  expect(inspectOperation(tree,{}, {responses:{200:{description:'OK',content:{'application/json':{schema:ref}}}}},'GET /x').state).toBe('missing');
});

test('MET1. Не ломаем пользовательские поля value и $ref внутри данных. Ссылку в схеме не пропускаем',()=>{
  const make=(obj:unknown)=>({...spec,paths:{'/example':{get:{responses:{200:{description:'OK',content:{'application/json':obj}}}}}}});
  expect(catalog(make({schema:{type:'object'},example:{$ref:'example'}}),1).complete).toBe(true);
  expect(catalog(make({schema:{type:'object',properties:{value:{$ref:'#/absent'}}}}),1).complete).toBe(false);
});

test('MET1. Примеры формы и заголовка, отсутствие утечки и переопределение общих примеров',()=>{
  const op={parameters:[{in:'header',name:'X-Key',schema:{type:'integer',example:'no'},example:2}],
    requestBody:{content:{'text/plain':{schema:{type:'string'},example:'hidden'}}},
    responses:{200:{description:'OK',content:{'application/json':{schema:{type:'integer'},examples:{sample:{externalValue:'https://example.invalid/'}}}}}}};
  const q=inspectOperation(spec,{},op,'POST /x');
  expect(q).toMatchObject({state:'partial',passed:1,failed:0,unknown:2});
  expect(JSON.stringify(q)).not.toMatch(/example.invalid|hidden/);
});
