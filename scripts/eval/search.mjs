// Node 26. Создание пустого шаблона и проверка разметки без базы и сети.
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { EVAL_LOCALES, externalPath, readEvalSet } from '../../tests/eval/score.ts';

const [, , command, path] = process.argv;
try {
  if (!path || !['init', 'check'].includes(command)) throw new Error('Передайте init или check и путь к каталогу');
  const dir = resolve(path);
  process.chdir(resolve(import.meta.dirname, '../..'));
  if (command === 'init') {
    const target = join(externalPath(dirname(dir)), basename(dir));
    mkdirSync(target, { mode: 0o700 });
    const save = (name, rows) => writeFileSync(join(target, name), JSON.stringify(rows, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    save('solutions.json', [{ ref: '', locale: '', title: '', what: '', steps: [''] }]);
    // null уже означает решение редактора. Незавершённая разметка должна провалить проверку.
    save('queries.json', EVAL_LOCALES.flatMap(locale => Array.from({ length: 30 }, (_, i) =>
      ({ id: locale + '-' + (i + 1), locale, query: '', expected: '' }))));
    console.log('Создан пустой шаблон на 90 запросов. Заполните оба файла.');
  } else {
    const { solutions, queries } = readEvalSet(dir, true);
    console.log('Решений ' + solutions.length + ', запросов ' + queries.length);
    for (const locale of EVAL_LOCALES) {
      const rows = queries.filter(q => q.locale === locale);
      const count = rows.filter(q => q.expected !== null).length;
      console.log(`${locale}: с решением ${count}, без решения ${rows.length - count}`);
    }
  }
} catch {
  console.error(command === 'init' ? 'Нужен новый каталог вне проекта в существующей папке.' :
    'Проверьте путь вне проекта, JSON, уникальность имён, ссылки и разметку 30 запросов каждого языка.');
  process.exitCode = 1;
}
