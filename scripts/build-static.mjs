// Только неизменяемые скрипты сборки. Динамические ответы и пользовательские файлы не затрагиваются.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';

const compress = promisify(brotliCompress);
const dir = join('.next', 'static', 'chunks');
const scripts = (await readdir(dir)).filter(name => /^[\w~-]+\.js$/.test(name));
if (!scripts.length) throw new Error('Нет скриптов Next.js для сжатия');
async function worker() {
  for (let name; (name = scripts.pop());) {
    const path = join(dir, name);
    const bytes = await compress(await readFile(path), {
      params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT, [constants.BROTLI_PARAM_QUALITY]: 11 },
    });
    await writeFile(path + '.br', bytes);
  }
}
await Promise.all(Array.from({ length: 3 }, worker));
