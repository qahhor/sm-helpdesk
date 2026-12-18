import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { previewCareMonth } from '@/modules/hdt/care-month';

const read = (file: string) => readFileSync('tests/fixtures/ret1/P0/' + file);
const portfolio = read('month/portfolio.csv');
const links = read('month/links.csv');
const clients = new Set(
  ['0001', '0002', '0003', '0004', '0005'].map((company) => '00000000-0000-4000-8000-000000000001/' + company),
);
const control = { rows: 5, links: 5, paidOpen: 4, paidClose: 4 };
const data = { portfolio, links, clients, control };

test('RET1. Продления считаются по фактам отдельно от оплаты, в том числе вне Hub', () => {
  const input = {
    ...data,
    period: '2026-11',
    renewals: read('month/renewals.csv'),
    control: { ...control, renewals: 3 },
  };
  expect(previewCareMonth(input)).toMatchObject({
    status: 'final',
    lost: 1,
    percent: 25,
    renewal: { due: 3, renewed: 2, notRenewed: 1, pending: 0, complete: true },
  });
  expect(previewCareMonth(data)).toMatchObject({ renewal: null });
  for (const value of [
    'C009,2026-11-02,renewed',
    'C001,2026-12-01,renewed',
    'C001,2026-11-31,renewed',
    'C001,2026-11-02,ok',
    'C001,2026-11-02,renewed\nC001,2026-11-10,renewed',
  ]) {
    expect(previewCareMonth({ ...input, renewals: Buffer.from('payer_key,due_on,result\n' + value) }).status).toBe(
      'rejected',
    );
  }
  expect(
    previewCareMonth({ ...input, renewals: Buffer.from('payer_key,due_on,result\nC001,2026-11-05,pending') }),
  ).toMatchObject({
    status: 'preliminary',
    percent: null,
    differences: ['renewals'],
    renewal: { pending: 1, complete: false },
  });
});

test('RET1 К01. Филиалы считаются один раз, новое подключение не компенсирует уход', () => {
  expect(previewCareMonth(data)).toMatchObject({
    status: 'final',
    paidOpen: 4,
    paidClose: 4,
    lost: 1,
    percent: 25,
    unknown: 0,
    linked: 4,
    linkedOpen: 3,
    outside: 1,
    reasons: { service: 1 },
  });
});
test('RET1 К02. Неполный месяц и расхождение итогов не показывают процент', () => {
  expect(previewCareMonth({ ...data, portfolio: read('unknown/portfolio.csv') })).toMatchObject({
    status: 'preliminary',
    unknown: 1,
    percent: null,
  });
  for (const field of Object.keys(control)) {
    expect(previewCareMonth({ ...data, control: { ...control, [field]: 8 } })).toMatchObject({
      status: 'preliminary',
      percent: null,
    });
  }
});
test('RET1. Строки с дублями, чужими привязками и отсутствующими клиентами не публикуются', () => {
  expect(previewCareMonth({ ...data, portfolio: read('duplicate/portfolio.csv') })).toMatchObject({
    status: 'rejected',
    error: { row: 7, field: 'payer_key' },
  });
  expect(previewCareMonth({ ...data, links: read('conflict/links.csv') })).toMatchObject({
    status: 'rejected',
    error: { row: 7, field: 'external_company_id' },
  });
  expect(previewCareMonth({ ...data, clients: new Set() })).toMatchObject({
    status: 'rejected',
    error: { row: 2, field: 'external_company_id' },
  });
  expect(
    previewCareMonth({ ...data, portfolio: Buffer.from(portfolio.toString().replace('service', '')) }),
  ).toMatchObject({
    status: 'rejected',
    error: { row: 3, field: 'reason_code' },
  });
});
test('RET1. Нулевая база, BOM и значения в кавычках', () => {
  const p = Buffer.from('\uFEFFpayer_key,paid_open,paid_close,reason_code,hub_scope\r\n"ABC",0,1,,unresolved\r\n');
  const l = Buffer.from('payer_key,server_id,external_company_id\r\n');
  expect(
    previewCareMonth({ ...data, portfolio: p, links: l, control: { rows: 1, links: 0, paidOpen: 0, paidClose: 1 } }),
  ).toMatchObject({ status: 'final', percent: null, unresolved: 1 });
});
test('RET1. Некорректные данные не отражаются в сообщении об ошибке', () => {
  for (const input of [
    Buffer.from([255]),
    Buffer.alloc(10 * 1024 * 1024),
    Buffer.from('private,wrong,header'),
    Buffer.from(portfolio.toString().replace('C001', '"private')),
  ]) {
    const result = previewCareMonth({ ...data, portfolio: input });
    expect(result.status).toBe('rejected');
    expect(JSON.stringify(result)).not.toContain('private');
  }
});
