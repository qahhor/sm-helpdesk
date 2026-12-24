import { expect, test } from 'vitest';
import { flowFor, goals } from '@/modules/hdr/api/contact-scripts';
import { matchesScript, scriptState, stepProblem, coverage, libraryParams } from '@/app/[locale]/(agent)/agent/contacts/script-directory';

const steps = flowFor('risk', true);
const item = { goal:'risk', title:'Риск ухода', owner:'Ирина', revision:12, status:'draft', mine:true, steps, channel:'chat' };

test('Поиск в библиотеке учитывает язык, ответственного, канал и проверку', () => {
  for (const find of [' ИРИНА ', 'риск', '12', steps[2].prompt.en, steps[1].hint!.uz]) {
    expect(matchesScript(item,{find})).toBe(true);
  }
  expect(matchesScript(item,{medium:'phone'})).toBe(false);
  expect(matchesScript({...item,channel:undefined},{medium:'phone'})).toBe(true);
  expect(matchesScript(item,{categoryGoal:'help'})).toBe(false);
  expect(matchesScript({...item,mine:false},{own:'1'})).toBe(false);
  expect(matchesScript(item,{state:'review'})).toBe(false);
  expect(scriptState('draft',true)).toBe('review');
  expect(scriptState('published',true)).toBe('published');
  expect(scriptState('revoked',true)).toBe('revoked');
  const query = {find:'тест',view:'other',saved:'1',goal:'risk',own:'1'};
  expect(libraryParams(query).toString()).toBe('view=library&find=%D1%82%D0%B5%D1%81%D1%82&own=1');
});

test('Редактор показывает конкретный шаг, поле и язык, не теряет переходы при смене языка', () => {
  for (const g of goals) expect(stepProblem(flowFor(g,true))).toBeNull();
  const changed = structuredClone(steps);
  changed[2].hint!.uz = ' ';
  expect(stepProblem(changed)).toMatchObject({index:2,field:'hint',lang:'uz'});
  changed[2].hint!.uz = 'Tekşiring';
  changed[1].routes = {};
  expect(stepProblem(changed)).toMatchObject({index:1,code:'empty'});
  changed[1].routes = {yes:'start'};
  expect(stepProblem(changed)?.code).toBe('cycle');
  changed[1].routes = {yes:'transfer'};
  expect(stepProblem(changed)?.code).toBe('unreachable');
});

test('Учебный разговор засчитывает только законченные пути и не удваивает общие переходы', () => {
  const c = coverage(steps, [['yes'],['unknown'],['later'],['yes','done'],['yes','assign']]);
  expect(c.covered.size).toBe(4);
  expect(c.covered.has('start.yes')).toBe(true);
  expect(c.missing.length + c.covered.size).toBe(c.count);
  expect(coverage(steps,[['yes']]).covered.size).toBe(0);
});
