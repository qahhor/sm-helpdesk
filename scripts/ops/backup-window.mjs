#!/usr/bin/env node
// Только сверка. Список проверенных баз, их начало WAL и фактический конец
// истории подтверждает DBA. Содержимое выгрузок проверяется при записи и учениях.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const segment = z.string().regex(/^[0-9A-F]{24}$/);
const evidence = z.strictObject({
  segmentMiB: z.int().min(1).max(1024).refine(value => Number.isInteger(Math.log2(value))),
  lastSegment: segment,
  bases: z.array(z.strictObject({
    name: z.string().regex(/^base-\d{8}T\d{6}Z\.tar\.age$/),
    completedAt: z.iso.datetime(),
    firstSegment: segment,
    endSegment: segment,
  })),
});
const day = 86_400_000;

// Номер недели с границей в понедельник UTC. Несколько запусков в один день
// не заменяют пропущенную неделю. На границе окна важен конец создания базы.
const week = time => Math.floor((time + 3 * day) / (7 * day));

export function checkWindow(input, baseNames, walNames, now = Date.now()) {
  const { bases, lastSegment, segmentMiB } = evidence.parse(input);
  const onRemote = new Set(baseNames);
  const unique = new Map();
  for (const base of bases) {
    const date = base.name.slice(5, 21);
    const started = Date.parse(date.replace(/^(....)(..)(..)T(..)(..)(..)Z$/, '$1-$2-$3T$4:$5:$6Z'));
    const end = Date.parse(base.completedAt);
    if (!Number.isFinite(started) || started > end || end > now) throw new Error('Неверное время базы');
    if (unique.has(base.name) && JSON.stringify(unique.get(base.name)) !== JSON.stringify(base)) throw new Error('Конфликт описи');
    unique.set(base.name, base);
  }
  const verified = [...unique.values()].filter(b => onRemote.has(b.name))
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  const weekly = new Map();
  for (const base of verified) {
    const key = week(Date.parse(base.completedAt));
    if (!weekly.has(key)) weekly.set(key, base.name);
  }
  const anchor = verified.find(b => Date.parse(b.completedAt) <= now - 14 * day);
  const keep = new Set([...weekly.values()].slice(0, 8));
  if (anchor) keep.add(anchor.name);
  // pg_basebackup -X none требует собственный диапазон WAL даже для базы
  // старше 14 суток. Возвращаем эти интервалы отдельно от непрерывного окна.
  const baseRanges = verified.filter(base => keep.has(base.name))
    .map(({ name, firstSegment, endSegment }) => ({ name, firstSegment, endSegment }));
  const errors = [];
  if (unique.size !== verified.length) errors.push('Нет подтверждённой базы в удалённом списке');
  const lastWeek = weekly.keys().next().value;
  if (!verified.length || now - Date.parse(verified[0].completedAt) > 7 * day) errors.push('Просрочена недельная копия');
  if (!Array.from({ length: 8 }, (_, i) => weekly.has(lastWeek - i)).every(Boolean)) errors.push('Нет восьми последовательных недель');
  if (!anchor) errors.push('Нет базы до начала окна 14 суток');
  else {
    const group = 4096 / segmentMiB;
    const index = name => {
      const offset = parseInt(name.slice(16), 16);
      if (offset >= group) throw new Error('Номер WAL не соответствует размеру сегмента');
      return parseInt(name.slice(8, 16), 16) * group + offset;
    };
    const ranges = [...baseRanges, { firstSegment: anchor.firstSegment, endSegment: lastSegment }];
    const found = new Set();
    for (const name of walNames) {
      if (!/^[0-9A-F]{24}\.age$/.test(name) || name.slice(0, 8) !== lastSegment.slice(0, 8)) continue;
      found.add(index(name.slice(0, 24)));
    }
    for (const { firstSegment: start, endSegment: end } of ranges) {
      if (start.slice(0, 8) !== lastSegment.slice(0, 8) || end.slice(0, 8) !== lastSegment.slice(0, 8)
          || start > end || end > lastSegment) {
        errors.push('Разные истории или неверный диапазон WAL');
        continue;
      }
      const first = index(start);
      const last = index(end);
      let count = 0;
      for (const value of found) if (value >= first && value <= last) count++;
      if (count !== last - first + 1) errors.push('Разрыв списка WAL ' + start + ' .. ' + end);
    }
  }
  return { ok: !errors.length, protectAll: errors.length > 0, errors, keep: [...keep], baseRanges, anchor: anchor?.name, firstSegment: anchor?.firstSegment };
}

function list(directory) {
  const remote = process.env.BACKUP_REMOTE;
  if (!remote || remote.startsWith('-') || !remote.includes(':')) throw new Error('Нет удалённого хранилища');
  const output = execFileSync('rclone', ['lsf', '--files-only', '--format', 'sp', '--separator', '|', remote + '/' + directory],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return output.split(/\r?\n/).filter(line => /^[1-9]\d*\|/.test(line)).map(line => line.slice(line.indexOf('|') + 1));
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw new Error('Нужна опись DBA');
    const report = checkWindow(JSON.parse(readFileSync(process.argv[2], 'utf8')), list('base'), list('wal'));
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 2;
  } catch {
    console.error('Цепочка не подтверждена, защитите все копии и оповестите DBA');
    process.exitCode = 2;
  }
}
