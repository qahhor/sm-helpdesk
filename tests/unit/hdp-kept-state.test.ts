import { expect, test } from 'vitest';
import { keptFailure } from '@/app/[locale]/(agent)/agent/problems/kept-state';
import { HdpError } from '@/modules/hdp/api';

// План HDP1, часть Б, У1: отказ модуля превращается в состояние формы. Найденные куски текста идут в состояние (их
// видит только автор текста у своей формы), а не в адрес страницы.

const t = (key: string, values?: Record<string, string>) => `${key}${values ? JSON.stringify(values) : ''}`;

test('находки: общее сообщение с видами и список найденных кусков с подписью вида', () => {
  const state = keptFailure(
    new HdpError('text_findings', {
      findings: [
        { kind: 'phone', text: '+998 90 123 45 67' },
        { kind: 'phone', text: '+998 71 000 00 00' },
        { kind: 'email', text: 'boss@acme.uz' },
      ],
    }),
    t,
  );
  expect(state.error).toBe('errors.text_findings{"kinds":"findings.phone, findings.email"}');
  expect(state.findings).toEqual([
    { label: 'findings.phone', text: '+998 90 123 45 67' },
    { label: 'findings.phone', text: '+998 71 000 00 00' },
    { label: 'findings.email', text: 'boss@acme.uz' },
  ]);
});

test('неизвестный код показывается как forbidden, неизвестный вид находки без подписи вида', () => {
  const state = keptFailure(new HdpError('text_findings', { findings: [{ kind: 'novel', text: 'x' }] }), t);
  expect(state.findings).toEqual([{ label: '', text: 'x' }]);
  expect(keptFailure(Object.assign(new HdpError('forbidden'), { code: 'unknown_code' }), t).error).toBe('errors.forbidden{"kinds":""}');
});

test('истёкший вход помечает состояние для ссылки "Войти заново"', () => {
  expect(keptFailure(new HdpError('stale_session'), t)).toMatchObject({ error: 'errors.stale_session{"kinds":""}', reauth: true });
  expect(keptFailure(new HdpError('invalid_input'), t).reauth).toBe(false);
});
