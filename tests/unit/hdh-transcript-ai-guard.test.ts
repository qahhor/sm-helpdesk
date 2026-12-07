import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { agentToolListing, definedAgentTools } from '@/modules/hda/agent/catalog';
import { AGENT_TOOLS } from '@/modules/hda/pref';

// C-I8 (ТЗ 19.17, 19.20; план C7, решение 9, "Строки изоляции", C-I8; решение 0296, "Исправляется без вопроса";
// решение 0273): у сервера MCP AI-сотрудника нет и не появится инструмента, который отдаёт расшифровку, итог разговора
// или запись звонка. Тест падает, если такое слово появится в имени, описании или схеме любого инструмента, или если
// код инструментов сервера MCP возьмёт таблицы и функции записей и расшифровок модуля каналов. Новый инструмент
// такого рода требует отдельного согласования (CLAUDE.md: инструменты MCP и данные в AI).

const FORBIDDEN = [/transcri/i, /recording/i, /record_url/i, /download_url/i, /audio/i, /voice/i, /расшифров/i, /запис[ьи] (разговор|звонк)/i, /kotib/i, /call_?summary/i];

test('C-I8: ни одно имя, описание и схема инструмента MCP не говорит о расшифровке и записи', () => {
  const listing = agentToolListing([...AGENT_TOOLS]);
  expect(listing.length).toBe(definedAgentTools().length);
  for (const tool of listing) {
    const text = JSON.stringify(tool);
    for (const word of FORBIDDEN) expect(word.test(text), `${tool.name}: ${word}`).toBe(false);
  }
  for (const name of AGENT_TOOLS) for (const word of FORBIDDEN) expect(word.test(name), `${name}: ${word}`).toBe(false);
});

test('C-I8: код сервера MCP и AI-помощника не обращается к записям и расшифровкам модуля каналов', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
    }
  };
  walk('src/modules/hda');
  expect(files.length).toBeGreaterThan(10);
  const offenders = files.filter((file) => /hdh_call_transcripts|hdh_call_recordings|callTranscripts|callRecordings|hdh\/api\/recordings|hdh\/transcriber|readTranscript/.test(readFileSync(file, 'utf8')));
  expect(offenders).toEqual([]);
});
