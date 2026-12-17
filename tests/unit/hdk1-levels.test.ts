import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// HDK1 К4: уровень доступа в пространстве читается одним помощником (levelTx), а числа уровней в коде и SQL модуля
// знаний и его экранов берутся из KB_LEVELS. Так смена шкалы правится в одном месте.

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const ROOTS = ['src/modules/hdk', 'src/app/[locale]/(agent)/agent/kb', 'src/app/[locale]/(agent)/agent/solutions'];
const sources = ROOTS.flatMap(files).map((path) => ({ path, text: readFileSync(path, 'utf8') }));

// Сравнение уровня с числом: `level >= 2`, `app.kb_level(x) < 4`, `app.kb_user_level(x, u) >= 1`.
const NUMERIC_LEVEL = /(\blevel\b\)?|kb_(?:user_)?level\([^)]*\)\)?|[lL]evel\w*\([^)]*\)\)?)\s*(>=|<=|<|>|===?)\s*[0-5]\b/;

describe('HDK1 К4: уровни пространства', () => {
  it('нет второго помощника levelIn', () => {
    expect(sources.filter((file) => /\blevelIn\b/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it('уровни сравниваются через KB_LEVELS, а не числами', () => {
    const found = sources.flatMap((file) =>
      file.text
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => NUMERIC_LEVEL.test(line))
        .map(({ index }) => `${file.path}:${index + 1}`),
    );
    expect(found).toEqual([]);
  });

  // План HDK2, Б20: уровень передаётся помощнику проверки и выбирается тернарником тоже через KB_LEVELS.
  it('уровень в вызове articleAt и в выборе уровня не числом', () => {
    const LEVEL_ARG = /\barticleAt(?:Tx)?\([^)]*,\s*[0-5]\s*\)|\?\s*[1-5]\s*:\s*[1-5]\b|\b(?:need|level)\s*=\s*[^;]*\?\s*[1-5]\b/;
    const found = sources.flatMap((file) =>
      file.text
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => LEVEL_ARG.test(line))
        .map(({ index }) => `${file.path}:${index + 1}`),
    );
    expect(found).toEqual([]);
  });
});

// HDK1 К9: слой core модуля знаний получает транзакцию (*Tx), а withActor и системного актора открывает api.
// Исключение: word-search.ts вкладывает пространства сотрудника в ключ поиска Typesense сам, чтобы вызывающий не мог
// забыть фильтр (документы чужого пространства не приходят ещё до чтения строк под RLS).
describe('HDK1 К9: транзакции открывает слой api', () => {
  it('core не импортирует withActor', () => {
    const core = files('src/modules/hdk/core').filter((path) => !path.replace(/\\/g, '/').endsWith('/word-search.ts'));
    const found = core.filter((path) => /import[^;]*\bwithActor\b[^;]*from '@\/db\/with-actor'/.test(readFileSync(path, 'utf8')));
    expect(found).toEqual([]);
  });
});
