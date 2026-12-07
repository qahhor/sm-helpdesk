import { expect, test } from 'vitest';
import { clientNumberOf, extensionOf, parsePbxBody, pbxBodyOf, pbxEventKey, storedPbxEvent } from '@/modules/hdh/pbx-events';

// События АТС OnlinePBX в общем виде (веха C6; ТЗ 19.4, 19.11; решение 0271): шесть событий в пять видов, номер клиента
// в международном виде, внутренний номер отдельно, ссылка на запись не берётся.

const now = 1_765_000_000;

test('входящий: клиент из caller, внутренний номер из callee; завершение с длительностями, без ссылки на запись', () => {
  const ev = parsePbxBody(
    { event: 'call-end', uuid: 'abc-1', direction: 'inbound', caller: '+998 (90) 111-02-21', callee: '101', date: '1764999990', call_duration: '30', dialog_duration: '21', download_url: 'https://x/1.mp3' },
    now,
  );
  expect(ev).toEqual({ kind: 'end', callId: 'abc-1', direction: 'in', clientNumber: '+998901110221', extension: '101', at: 1_764_999_990, callS: 30, dialogS: 21 });
  expect(JSON.stringify(ev)).not.toContain('mp3');
  expect(storedPbxEvent(ev)).toEqual(ev);
});

test('исходящий: клиент из callee, сотрудник из caller; перевод это ответ; внутренний звонок и неизвестный вид не берутся', () => {
  expect(parsePbxBody({ event: 'call-start', uuid: 'o-1', direction: 'outbound', caller: '103', callee: '901110261', date: now }, now)).toMatchObject({ kind: 'start', direction: 'out', clientNumber: '+998901110261', extension: '103' });
  expect(parsePbxBody({ event: 'call-transfer-answered', uuid: 'o-2', direction: 'inbound', caller: '998901110261', callee: '104' }, now)).toMatchObject({ kind: 'answered', extension: '104', at: now });
  expect(parsePbxBody({ event: 'call-start', uuid: 'i-1', direction: 'local', caller: '101', callee: '102' }, now)).toBeNull();
  expect(parsePbxBody({ event: 'call-record', uuid: 'r-1', direction: 'inbound' }, now)).toBeNull();
  expect(parsePbxBody({ event: 'call-start', uuid: 'bad uuid!', direction: 'inbound' }, now)).toBeNull();
});

test('номера: короткий это внутренний, девять цифр это местный номер Узбекистана', () => {
  expect(clientNumberOf('101')).toBeNull();
  expect(clientNumberOf('901234567')).toBe('+998901234567');
  expect(clientNumberOf('79161234567')).toBe('+79161234567');
  expect(extensionOf('101')).toBe('101');
  expect(extensionOf('998901234567')).toBeNull();
});

test('тело формой и JSON; ключ события различает дозвон и ответ разных сотрудников', () => {
  expect(pbxBodyOf('event=call-start&uuid=u1&direction=inbound', 'application/x-www-form-urlencoded')).toEqual({ event: 'call-start', uuid: 'u1', direction: 'inbound' });
  expect(pbxBodyOf('{"event":"call-start"}', 'application/json')).toEqual({ event: 'call-start' });
  expect(pbxBodyOf('not json', 'application/json')).toBeNull();
  const base = { callId: 'u1', direction: 'in' as const, clientNumber: null, at: now, callS: null, dialogS: null };
  expect(pbxEventKey({ ...base, kind: 'ringing', extension: '101' })).not.toBe(pbxEventKey({ ...base, kind: 'ringing', extension: '102' }));
  expect(pbxEventKey({ ...base, kind: 'end', extension: '101' })).toBe('c:u1:end');
});
