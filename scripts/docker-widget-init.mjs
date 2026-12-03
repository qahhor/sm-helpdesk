import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { prepareWidgetDemo } from './db/widget-demo.mjs';

// Однократная настройка учебного Docker-проекта. Долгоживущий сервер демонстрации читает только открытый ключ.
const cli = (args) => execFileSync(process.execPath, ['hub.mjs', ...args], { encoding: 'utf8' });
cli(['server:add', '--code', 'mock', '--name', 'Тестовый Smartup', '--base-url', 'http://localhost:3190',
  '--issuer', 'http://localhost:3190', '--client-id', 'hub', '--default', '--role-map', '{"director":"client_admin"}']);
const info = cli(['server:widget', '--code', 'mock', '--key-mode', 'jwks', '--jwks-url', 'http://localhost:3190/context-jwks.json',
  '--embed-origins', 'http://localhost:3190']);
const key = /Ключ встраивания: ([a-f0-9]{32})/.exec(info)?.[1];
if (!key) throw new Error('Не удалось получить открытый ключ учебного виджета');
await prepareWidgetDemo();
writeFileSync('/demo/embed-key', key, 'utf8');
