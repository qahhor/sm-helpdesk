import { expect, test } from 'vitest';
import { compareKnowledge, knowledgeGroups, type Observation } from '@/modules/hdt/knowledge-impact';

const row=(linked:boolean,props:Partial<Observation>={}):Observation=>({
  ticket:'1',number:'1',module:'orders',language:'ru',kind:'question',tez:false,mature:true,trusted:true,expired:false,
  reopened:false,repeats:0,pending:0,links:linked?[{number:3,channels:['staff']}]:[],unverified:false,
  following:[],...props,
});

test('Сравнение учитывает состав обращений со статьями, не усредняет доли и не подмешивает другие группы',()=>{
  const data=[row(true,{repeats:2}),row(true),row(true,{language:'uz'}),row(false,{repeats:1}),
    row(false,{language:'uz'}),row(false,{language:'uz'}),row(false,{kind:'incident',repeats:1}),
    row(false,{tez:true}),row(true,{module:'other'}),row(false,{unverified:true,repeats:2})];
  const result=compareKnowledge(data);
  expect(result).toMatchObject({matched:3,base:3,linked:4,groups:2});
  expect(result.points).toBeCloseTo(-100/3);
  // Два повторных номера у одного решения. Число обращений и доля решений с повтором различаются.
  expect(result).toMatchObject({tickets:2,expectedTickets:2});
  const current=compareKnowledge([row(true,{repeats:2}),row(false),row(false,{repeats:3})]);
  expect(current).toMatchObject({tickets:2,expectedTickets:1.5,points:50});
  expect(compareKnowledge([row(true),row(false,{module:null})]).points).toBeNull();
});

test('Пока окно открыто, личность неизвестна или решение на разборе, доли не вводят в заблуждение',()=>{
  const data=[row(true),row(false)];
  for(const props of [{expired:true},{trusted:false},{mature:false},{pending:1}]){
    expect(compareKnowledge([row(true,props),row(false)]).points).toBeNull();
  }
  expect(compareKnowledge([...data,row(false,{pending:1})]).points).toBeNull();
  expect(compareKnowledge([...data,row(true,{mature:false})]).matched).toBe(1);
  expect(compareKnowledge([]).points).toBeNull();
});

test('Один исход со статьёй в двух каналах учитывается один раз, повторное открытие отдельно',()=>{
  const a=row(true,{links:[{number:3,channels:['staff','opened']},{number:4,channels:['tez']}],repeats:2,reopened:true});
  const data=[a,row(false,{repeats:1}),row(false,{unverified:true}),row(false,{mature:false})];
  const result=knowledgeGroups(data);
  expect(result.linked).toMatchObject({eligible:1,repeated:1,tickets:2,reopened:1});
  expect(result.without.eligible).toBe(1);
  expect(result.articles.map(x=>x.stats.eligible)).toEqual([1,1]);
  expect(result.gaps[0]?.stats).toMatchObject({eligible:1,repeated:1,fresh:1});
  expect(result.unverified).toBe(1);
});
