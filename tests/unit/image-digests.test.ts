import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { looseImages } from '../../scripts/ops/image-digests.mjs';

// Проверка digest образов перед выкладкой (план AU2, И3-8; аудит 16.12.2026, S6). Сторонние образы закреплены по
// digest. Образы, которые собираются на сервере (портал, выгрузка PDF, расшифровка), проверяются по их Dockerfile.

const pin = '@sha256:' + 'a'.repeat(64);

test('настоящие compose.prod.yaml и Dockerfile своих образов проходят проверку', () => {
  expect(looseImages(readFileSync('compose.prod.yaml', 'utf8'), (path: string) => readFileSync(path, 'utf8'))).toEqual([]);
});

test('сторонний образ без digest не проходит, свои образы из переменных проходят', () => {
  const compose = [
    'services:',
    '  web:',
    '    image: ${HUB_IMAGE:?задайте HUB_IMAGE}',
    '  export:',
    '    image: ${KB_EXPORT_IMAGE:-smartuphub:kb-export}',
    '  asr:',
    '    image: ${ASR_IMAGE:-smartuphub:asr}',
    `  caddy:`,
    `    image: caddy:2.11.9${pin}`,
    '  redis:',
    '    image: redis:8',
  ].join('\n');
  const dockerfiles = (path: string) => `FROM node:26${pin}\n# ${path}`;
  expect(looseImages(compose, dockerfiles)).toEqual(['redis:8']);
});

test('базовый образ своего образа без digest не проходит', () => {
  const compose = 'services:\n  asr:\n    image: ${ASR_IMAGE:-smartuphub:asr}\n';
  const dockerfiles = (path: string) => (path === 'docker/asr/Dockerfile' ? `FROM rust:1.97${pin} AS build\nFROM debian:trixie-slim\n` : '');
  expect(looseImages(compose, dockerfiles)).toEqual(['docker/asr/Dockerfile: debian:trixie-slim']);
});

test('неизвестная переменная образа не проходит: новый свой образ добавляется в перечень сценария', () => {
  expect(looseImages('services:\n  x:\n    image: ${OTHER_IMAGE:-x:1}\n', () => '')).toEqual(['${OTHER_IMAGE:-x:1}']);
});
