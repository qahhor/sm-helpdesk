import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Идеи Crisp, CR-6 (план U2, шаг U2-9): токены движения. Новое сообщение чата и всплывающие блоки за 200 мс с мягкой
// посадкой, открытие панели виджета так же; при "меньше движения" ничего не движется (классы только motion-safe,
// в загрузчике отдельное правило prefers-reduced-motion).

const read = (file: string) => readFileSync(file, 'utf8');

test('токены движения в tokens.css', () => {
  const tokens = read('src/ui/tokens.css');
  expect(tokens).toContain('--ease-out-soft: cubic-bezier(0.2, 0.8, 0.2, 1);');
  expect(tokens).toContain('--animate-message-in: message-in 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) both;');
  expect(tokens).toContain('--animate-pop-in: pop-in 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) both;');
  expect(tokens).toMatch(/@keyframes message-in \{/);
  expect(tokens).toMatch(/@keyframes pop-in \{/);
});

test('анимации стоят только с вариантом motion-safe', () => {
  for (const file of ['src/ui/site-chat/SiteChat.tsx', 'src/ui/widget/TicketView.tsx', 'src/ui/widget/SuggestionCard.tsx']) {
    const src = read(file);
    expect(src).toMatch(/motion-safe:animate-(message|pop)-in/);
    expect(src).not.toMatch(/(?<!motion-safe:)\banimate-(message|pop)-in/);
  }
});

test('загрузчики открывают панель за 200 мс и без анимации при "меньше движения"', () => {
  for (const file of ['public/widget/v1/hub-widget.js', 'public/widget/v1/site-widget.js']) {
    const src = read(file);
    expect(src).toContain('.panel:not([hidden]){animation:hub-in .2s cubic-bezier(.2,.8,.2,1)}');
    expect(src).toContain('@media (prefers-reduced-motion:reduce){.panel:not([hidden]){animation:none}}');
  }
});
