import { expect, test } from 'vitest';
import { classifyHandoff, summarizeTez, type TezTicket, matchesTez } from '@/modules/hdt/tez-impact';
import { AI_HANDOFF_REASONS } from '@/modules/hdt/pref';

const answer={linked:true, flagged:false, reason:null, result:null};
const ticket=(part:Partial<TezTicket>={}):TezTicket=>({
  number:'1',module:null,language:'ru',source:'portal',state:'resolved_by_ai',reason:null,settled:true,
  human:0,after:0,wait:null,waiting:null,score:null,feedback:['helped'],reopened:false,clarified:false,
  answers:[answer],peerGroup:1,peers:2,peerReplies:3,...part,
});

test('Тез. Одно обращение с несколькими ответами, обратная связь и проверка по разным основаниям',()=>{
  const s=summarizeTez([ticket({score:5,answers:[answer,{...answer,linked:false},
    {...answer,flagged:true,reason:'wrong_solution',result:'solution_fixed'}]}),
    ticket({state:'active',settled:false,feedback:[],answers:[],clarified:true}),
    ticket({state:'handed_off',reason:'not_helped',score:2,reopened:true,human:1})]);
  expect(s).toMatchObject({handled:3,solved:1,active:1,passed:1,answered:2,clarified:1,helped:2,reopened:1,
    answers:4,linked:3,flagged:1,reviewed:1,unreviewed:0,rated:1,positive:1});
  expect(s.reviews).toEqual([{key:'solution_fixed',count:1}]);
  expect(s.flags).toEqual([{key:'wrong_solution',count:1}]);
});

test('Тез. Передачи без ответа, служебные сообщения и ожидание не становятся нулевым временем',()=>{
  const base={state:'handed_off',reason:'no_solution',answers:[],feedback:[],settled:false} as const;
  const rows=[ticket({...base,answers:[],feedback:[],waiting:50}),ticket({...base,answers:[],feedback:[],wait:17,human:2,after:2}),
    ticket({...base,answers:[],feedback:[],settled:true}),ticket({...base,answers:[],feedback:[],reason:'staff_replied',human:1})];
  const s=summarizeTez(rows);
  expect(s).toMatchObject({wait:17,waiting:1,after:2,longest:50,answered:0,passed:4});
  expect(s.reasons[0]).toMatchObject({key:'no_solution',count:3,waiting:1,wait:17});
  expect(rows.filter(r=>matchesTez(r,'waiting'))).toHaveLength(1);
  expect(classifyHandoff('p1')).toBe('required');
  expect(classifyHandoff('no_solution')).toBe('knowledge');
  expect(classifyHandoff('customer_request')).toBe('request');
  expect(AI_HANDOFF_REASONS.every(reason=>!!classifyHandoff(reason))).toBe(true);
});

test('Тез. Сопоставление обращений использует веса, без пары, с незавершённым исходом и без данных оценки нет',()=>{
  const s=summarizeTez([ticket(),ticket(),ticket({number:'2',peerGroup:2,peers:1,peerReplies:4,human:2,state:'handed_off',reason:'not_helped'}),
    ticket({settled:false,state:'active',human:1}),ticket({peers:0,peerReplies:0})]);
  expect(s.comparison).toEqual({settled:4,matched:3,controls:3,observed:2,expected:7});
  expect(summarizeTez([])).toMatchObject({wait:null,longest:null,comparison:{expected:null}});
  expect(summarizeTez([ticket({peers:0})]).comparison.expected).toBeNull();
});
