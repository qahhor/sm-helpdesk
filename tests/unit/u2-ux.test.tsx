import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-4а (docs/archive/plans/U2.md; решение 0384): правила UX листа UX холста. Обязательное поле со звёздочкой,
// полоса несохранённых изменений с "Отменить" и подсказкой клавиши сохранения, подсказка клавиши мелко и серым.

const { SaveBar } = await import('@/ui/components/SaveBar');
const { KeyHint } = await import('@/ui/components/KeyHint');
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

test('обязательное поле: звёздочка после подписи цветом ошибки, программа экранного доступа её не читает', () => {
  const css = readFileSync('src/ui/forms.css', 'utf8');
  expect(css).toMatch(/label:has\(\+ :is\(input, textarea, select\):required\)::after/);
  expect(css).toMatch(/label\[data-required\]::after/);
  expect(css).toContain('content: "*" / ""');
  expect(css).toContain('var(--color-destructive-on-bg)');
  expect(readFileSync('src/app/globals.css', 'utf8')).toContain('@import "../ui/forms.css";');
});

test('подсказка клавиши: мелко и серым, сочетание в kbd, скрывается выключателем (data-key-hint)', () => {
  const out = html(<KeyHint keys="Alt+S" label="сохранить" />);
  expect(out).toMatch(/^<span data-key-hint="" class="[^"]*text-xs[^"]*text-muted-foreground/);
  expect(out).toContain('<kbd');
  expect(out).toContain('Alt+S');
  expect(out).toContain('сохранить');
});

test('полоса сохранения с подписями: состояние формы, "Отменить" и подсказка Alt+S; без подписей как раньше', () => {
  const labels = { unsaved: 'Есть несохранённые изменения. Они попадут в журнал аудита.', undo: 'Отменить', key: 'сохранить' };
  const out = html(
    <SaveBar labels={labels}>
      <button type="submit">Сохранить</button>
    </SaveBar>,
  );
  expect(out).toContain('data-save-bar=""');
  // До первой правки сообщения нет, кнопки "Отменить" нет: она появляется вместе с несохранёнными изменениями.
  expect(out).toMatch(/role="status"[^>]*><\/p>/);
  expect(out).not.toContain('>Отменить<');
  expect(out).toContain('Alt+S');
  const plain = html(<SaveBar status="Сохранено"><button type="submit">Сохранить</button></SaveBar>);
  expect(plain).toMatch(/role="status"[^>]*>Сохранено</);
  expect(plain).not.toContain('data-key-hint');
});

test('страницы настроек передают подписи полосы сохранения', () => {
  for (const file of [
    'src/app/[locale]/(agent)/agent/settings/ai/page.tsx',
    'src/app/[locale]/(agent)/agent/settings/channels/TelephonySection.tsx',
    'src/app/[locale]/(agent)/agent/settings/channels/WhatsAppSection.tsx',
  ])
    expect(readFileSync(file, 'utf8'), file).toMatch(/<SaveBar labels=\{await saveBarLabels\(\)\}>/);
  // Форма записи клиентская (HDH1, Г3): подписи берёт серверная обёртка и передаёт форме.
  expect(readFileSync('src/app/[locale]/(agent)/agent/settings/channels/RecordingSection.tsx', 'utf8')).toMatch(/saveBar: await saveBarLabels\(\)/);
  expect(readFileSync('src/app/[locale]/(agent)/agent/settings/channels/RecordingForm.tsx', 'utf8')).toMatch(/<SettingsForm[\s\S]*saveBar=\{labels\.saveBar\}/);
  for (const locale of ['ru', 'en', 'uz']) {
    const bar = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).common.saveBar;
    expect(bar?.unsaved && bar?.undo && bar?.key, locale).toBeTruthy();
  }
});

// --- U2-4б: подсказки клавиш всегда, выключатель в профиле ---

test('выключатель подсказок: кука hub_key_hints, корень рабочего места data-key-hints, правило стилей прячет подсказки', async () => {
  const { KEY_HINTS_COOKIE, keyHintsCookieName, keyHintsOn } = await import('@/ui/key-hints');
  expect(KEY_HINTS_COOKIE).toBe('hub_key_hints');
  expect(keyHintsCookieName(true)).toBe('__Host-hub_key_hints');
  expect(keyHintsCookieName(false)).toBe('hub_key_hints');
  expect(keyHintsOn(undefined)).toBe(true);
  expect(keyHintsOn('off')).toBe(false);
  expect(keyHintsOn('on')).toBe(true);
  expect(readFileSync('src/ui/forms.css', 'utf8')).toMatch(/\[data-key-hints="off"\] \[data-key-hint\]\s*\{\s*display: none;/);
  expect(readFileSync('src/ui/shell/agent/AgentRoot.tsx', 'utf8')).toContain("data-key-hints={keyHints ? 'on' : 'off'}");
  expect(readFileSync('src/ui/shell/agent/AgentShell.tsx', 'utf8')).toContain('keyHintsOn(');
  expect(readFileSync('src/app/[locale]/(agent)/agent/account/page.tsx', 'utf8')).toContain('<KeyHintsSwitch');
  expect(readFileSync('src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx', 'utf8')).toMatch(/<KeyHint keys="Ctrl\+Enter"/);
  for (const locale of ['ru', 'en', 'uz']) {
    const m = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    expect(m.agent.account.keyHints?.title && m.agent.account.keyHints?.label && m.agent.ticket.composer.keySend && m.agent.ticket.composer.keyNote, locale).toBeTruthy();
  }
});

// --- U2-4г: подтверждение ответа клиенту ---

test('ответ клиенту в обращении уходит только после подтверждения; заметка без подтверждения', () => {
  const composer = readFileSync('src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx', 'utf8');
  expect(composer).toContain('data-reply-confirm=""');
  expect(composer).toMatch(/if \(!internal && labels\.confirm && !confirmed\.current && by\?\.getAttribute\('name'\) !== 'acceptVersion'\)/);
  expect(composer).toContain('event.preventDefault()');
  expect(composer).toContain('requestSubmit(submitter.current');
  const page = readFileSync('src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx', 'utf8');
  expect(page).toContain("t('ticket.composer.confirm.title'");
  // Живой чат сайта без окна: ответы там идут репликами разговора.
  expect(page).toContain("confirm: ticket.source === 'chat' ? null");
  for (const locale of ['ru', 'en', 'uz']) {
    const confirm = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.ticket.composer.confirm;
    expect(confirm?.title && confirm?.titleNoName && confirm?.text && confirm?.send && confirm?.cancel, locale).toBeTruthy();
  }
});
