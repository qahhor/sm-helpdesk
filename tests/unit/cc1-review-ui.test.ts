import {expect, test} from 'vitest';
import {deskHref,deskParams} from '@/app/[locale]/(agent)/agent/contacts/desk';
import {previewReview, reviewTone} from '@/app/[locale]/(agent)/agent/contacts/review';

const keys = ['understood','correct','clarity','tone','process'];
const graded = () => {
  const form = new FormData();
  keys.forEach((key,i) => form.set(key, [2,2,1,2,1][i]!.toString()));
  return form;
};
test('Фильтры оценки возвращают на нужную страницу без служебных параметров', () => {
  const queue = deskParams('view=review&find=SUP-1023&channel=chat&reviewStatus=pending&page=50&back=/xyz&id=123&saved=1');
  expect(Object.fromEntries(queue)).toEqual({view:'review',find:'SUP-1023',channel:'chat',reviewStatus:'pending',page:'50'});
  expect(deskHref(queue,{sample:'risk'})).not.toContain('page');
  expect(deskParams('view=review&drafts=1&page=-50').toString()).toBe('view=review&drafts=1');
  expect(reviewTone('insufficient')).not.toEqual(reviewTone('published'));
});
test('Отсутствие материала, нулевой результат и неполные оценки различаются', () => {
  const data = new FormData();
  const check = () => previewReview(data,keys,true,false,false);
  expect(check()).toEqual({score:null});
  expect(previewReview(data,keys,true,false,true)).toMatchObject({error:'needDecision'});
  data.set('tone','0');
  expect(check()).toMatchObject({error:'needGrade',field:'understood'});
  keys.forEach(k => data.set(k,'0'));
  expect(check()).toMatchObject({error:'needMessage'});
  data.set('messageId','example');
  expect(check()).toEqual({score:0});
});
test('Оценка переписки и проверка отдельных обоснований', () => {
  const data = graded();
  data.set('messageId','example');
  expect(previewReview(data,keys,true,false,false)).toEqual({score:80});
  expect(previewReview(data,keys,true,true,false)).toMatchObject({field:'clarity.reason'});
  for (const name of ['clarity','process']) {
    data.set(name+'.reason','Пример');
    data.set(name+'.messageId','example');
  }
  expect(previewReview(data,keys,true,true,false)).toEqual({score:80});
  data.set('critical','1');
  expect(previewReview(data,keys,true,true,false)).toMatchObject({field:'understood.reason'});
  expect(previewReview(data,keys,true,false,false)).toEqual({score:0});
});
test('Фрагмент звонка проверяется с нулевой секунды, учитываются говорящий, язык и границы', () => {
  const data=graded();
  const check = () => previewReview(data,keys,false,false,false);
  data.set('from','0');
  data.set('to','14');
  data.set('speaker','mixed');
  data.set('language','ru');
  expect(check()).toMatchObject({error:'needAudio'});
  data.set('speaker','staff');
  expect(check()).toEqual({score:80});
  data.set('tone.from','3');
  data.set('tone.to','15');
  expect(check()).toMatchObject({error:'needProof'});
  data.set('tone.to','14');
  expect(check()).toEqual({score:80});
  data.set('to','0');
  expect(check()).toMatchObject({error:'needAudio'});
});
