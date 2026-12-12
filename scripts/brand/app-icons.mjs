// Значки приложения рабочего места (план CMP1-2, решение 0351): квадратные PNG из официального знака
// docs/brand/logo/smartup-mark.svg без правки рисунка. Знак по центру на белом фоне и занимает 70% кадра: целиком
// внутри безопасного круга значка с маской (80%), как аватар бренда (знак в 76% кадра, BRAND-GUIDE).
// Запуск вручную после смены знака: node scripts/brand/app-icons.mjs. Файлы кладутся в docs/brand/app-icons/ и
// копией в public/brand/app-icons/; тест tests/unit/tez-assets.test.ts сверяет копии.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const SIZES = { 'app-icon-180.png': 180, 'app-icon-192.png': 192, 'app-icon-512.png': 512 };
const MARK_SHARE = 0.7;

const svg = readFileSync('docs/brand/logo/smartup-mark.svg', 'utf8');
mkdirSync('docs/brand/app-icons', { recursive: true });
mkdirSync('public/brand/app-icons', { recursive: true });
const browser = await chromium.launch();
try {
  for (const [name, size] of Object.entries(SIZES)) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const mark = Math.round(size * MARK_SHARE);
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    await page.setContent(
      `<html><body style="margin:0;width:${size}px;height:${size}px;background:#FFFFFF;display:flex;align-items:center;justify-content:center"><img src="${src}" width="${mark}" height="${mark}"></body></html>`,
    );
    await page.locator('img').evaluate((img) => img.decode());
    await page.screenshot({ path: `docs/brand/app-icons/${name}`, omitBackground: false });
    copyFileSync(`docs/brand/app-icons/${name}`, `public/brand/app-icons/${name}`);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('Значки приложения:', Object.keys(SIZES).join(', '));
