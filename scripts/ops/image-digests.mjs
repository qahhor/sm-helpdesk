#!/usr/bin/env node
// Проверка digest образов перед выкладкой (план AU2, И3-8; аудит 16.12.2026, S6). Запускается в scripts/ops/release-check.mjs без
// установки зависимостей: только Node.js. Сторонние образы в compose.prod.yaml закреплены по digest. Свои образы
// задаются переменной и поставляются готовыми: их проверяет Dockerfile, у которого каждый внешний FROM по digest.
// Код выхода 1 и список образов без digest, если такие есть.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DIGEST = /@sha256:[0-9a-f]{64}$/;

/** Свои образы: переменная в compose.prod.yaml и Dockerfile, по которому образ собирается. */
const OWN_IMAGES = {
  HUB_IMAGE: 'Dockerfile',
  KB_EXPORT_IMAGE: 'docker/kb-export/Dockerfile',
  ASR_IMAGE: 'docker/asr/Dockerfile',
};

/** Внешние образы FROM без digest. Стадии сборки (FROM deps) и аргументы (FROM ${NODE_IMAGE}) раскрываются. */
function looseBases(path, text) {
  const args = Object.fromEntries([...text.matchAll(/^ARG\s+(\w+)=(\S+)/gm)].map((m) => [m[1], m[2]]));
  const stages = new Set();
  const loose = [];
  for (const m of text.matchAll(/^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/gim)) {
    const image = m[1].replace(/^\$\{?(\w+)\}?$/, (_all, name) => args[name] ?? _all);
    if (!stages.has(image) && !DIGEST.test(image)) loose.push(`${path}: ${image}`);
    if (m[2]) stages.add(m[2]);
  }
  return loose;
}

/**
 * Образы без digest: сторонние из compose и базовые образы своих Dockerfile.
 * @param {string} compose текст compose.prod.yaml
 * @param {(path: string) => string} read чтение Dockerfile по пути от корня репозитория
 * @returns {string[]}
 */
export function looseImages(compose, read) {
  const loose = [];
  const checked = new Set();
  for (const m of compose.matchAll(/^\s+image:\s*(\S+)/gm)) {
    const image = m[1];
    const own = /^\$\{(\w+)[:?-]/.exec(image)?.[1];
    if (own && own in OWN_IMAGES) {
      const path = OWN_IMAGES[own];
      if (!checked.has(path)) loose.push(...looseBases(path, read(path)));
      checked.add(path);
    } else if (!DIGEST.test(image)) loose.push(image);
  }
  return loose;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const loose = looseImages(readFileSync('compose.prod.yaml', 'utf8'), (path) => readFileSync(path, 'utf8'));
  if (loose.length > 0) {
    console.error(`Образы без digest:\n${loose.join('\n')}`);
    process.exit(1);
  }
  console.log('Все образы закреплены по digest');
}
