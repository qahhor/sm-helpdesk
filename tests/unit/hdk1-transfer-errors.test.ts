import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import { importFailureCode, isTransferError, TRANSFER_ERROR_CODES, TransferError } from '@/modules/hdk/transfer/errors';

// HDK1 К2: коды отказа разбора файла импорта собраны в одном списке. Каждый код доходит до отчёта импорта своим
// текстом, неизвестная ошибка становится file_invalid, а новый код без текста ломает этот тест.

const warnings = (messages: typeof ru) => messages.agent.kb.imports.warnings as Record<string, string>;

describe('HDK1 К2: коды ошибок импорта', () => {
  it('у каждого кода есть текст отчёта на трёх языках', () => {
    for (const messages of [ru, uz, en]) {
      const missing = TRANSFER_ERROR_CODES.filter((code) => !warnings(messages as typeof ru)[code]);
      expect(missing).toEqual([]);
    }
  });

  it('код ошибки разбора сохраняется, прочие ошибки дают file_invalid', () => {
    for (const code of TRANSFER_ERROR_CODES) {
      const error = new TransferError(code);
      expect(isTransferError(error)).toBe(true);
      expect(error.message).toBe(code);
      expect(importFailureCode(error)).toBe(code);
    }
    expect(importFailureCode(new Error('openapi_invalid'))).toBe('file_invalid');
    expect(importFailureCode(new SyntaxError('x'))).toBe('file_invalid');
    expect(importFailureCode('boom')).toBe('file_invalid');
  });

  it('разбор файла бросает только TransferError с кодом из списка', () => {
    const dir = 'src/modules/hdk/transfer';
    const plain = readdirSync(dir)
      .filter((name) => name.endsWith('.ts') && name !== 'source-fetch.ts')
      .flatMap((name) => (readFileSync(join(dir, name), 'utf8').match(/throw new Error\('[a-z_]+'\)/g) ?? []).map((hit) => `${name}: ${hit}`));
    expect(plain).toEqual([]);
  });
});
