import { expect, test } from 'vitest';
import { compareVersions, orgModuleBoost, versionFit } from '@/modules/hdk/client-fit';
import { ORG_MODULE_BOOST } from '@/modules/hdk/pref';

// Справка под клиента (план EXT1-4, KX-1, решение 0344): множитель модулей организации и пометка версии.

test('множитель только статьям модулей организации', () => {
  const fit = { moduleIds: ['m1', 'm2'], version: null };
  expect(orgModuleBoost('m1', fit)).toBe(ORG_MODULE_BOOST);
  expect(orgModuleBoost('m3', fit)).toBe(1);
  expect(orgModuleBoost(null, fit)).toBe(1);
  expect(orgModuleBoost('m1', null)).toBe(1);
});

test('версии сравниваются по числам, недостающая часть равна нулю', () => {
  expect(compareVersions('5.2', '5.10')).toBeLessThan(0);
  expect(compareVersions('5.2', '5.2.0')).toBe(0);
  expect(compareVersions('5.2.1', '5.2')).toBeGreaterThan(0);
  expect(compareVersions('6.0', '5.99')).toBeGreaterThan(0);
  expect(compareVersions('5.x', '5.2')).toBeNull();
});

test('пометка версии: равная и старшая статья для вашей версии, новее: для версии X, без данных ничего', () => {
  const fit = { moduleIds: [], version: '5.2' };
  expect(versionFit('5.2', fit)).toBe('yours');
  expect(versionFit('5.1.9', fit)).toBe('yours');
  expect(versionFit('5.10', fit)).toBe('newer');
  expect(versionFit(null, fit)).toBeNull();
  expect(versionFit('5.2', { moduleIds: [], version: null })).toBeNull();
  expect(versionFit('5.2', null)).toBeNull();
  expect(versionFit('bad', fit)).toBeNull();
});
