import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { buildSiteWidget, SITE_WIDGET_OUTPUT } from '../../scripts/widget-build.mjs';

// Загрузчик виджета для сайтов (план EXT1-3, задача 5). Собранный файл public/widget/v1/site-widget.js выполняется в
// node:vm с простым окном и документом: поддельные элементы умеют ровно то, что вызывает загрузчик.

const HUB = 'https://hub.smartup.example';
const KEY = 'b'.repeat(32);

type Listener = (event: Record<string, unknown>) => void;

class El {
  className = '';
  textContent = '';
  hidden = false;
  title = '';
  src = '';
  type = '';
  tabIndex = 0;
  referrerPolicy = '';
  children: El[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  shadow: El | null = null;
  constructor(
    readonly tag: string,
    private readonly env: Env,
  ) {}
  setAttribute(name: string, value: string) {
    if (name === 'style') throw new Error('встроенный стиль запрещён политикой CSP сайта');
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  appendChild(child: El) {
    this.children.push(child);
    return child;
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  attachShadow(init: { mode: string }) {
    expect(init.mode).toBe('closed');
    this.shadow = Object.assign(new El('#shadow', this.env), { adoptedStyleSheets: [] as unknown[] });
    return this.shadow;
  }
  focus() {
    this.env.doc.activeElement = this;
  }
  click() {
    for (const fn of this.listeners.get('click') ?? []) fn({});
  }
}

type Env = {
  win: Record<string, unknown> & { SmartupSiteWidget?: { open(mode?: string): void; close(): void } };
  doc: { activeElement: unknown; body: El; listeners: Map<string, Listener[]> };
  created: El[];
  error: ReturnType<typeof vi.fn>;
};

const source = readFileSync(SITE_WIDGET_OUTPUT, 'utf8');

function boot(script: { src: string; key?: string; lang?: string }): Env {
  const env = { created: [] as El[], error: vi.fn() } as unknown as Env;
  const attrs: Record<string, string> = { ...(script.key ? { 'data-key': script.key } : {}), ...(script.lang ? { 'data-lang': script.lang } : {}) };
  const doc = {
    activeElement: null as unknown,
    listeners: new Map<string, Listener[]>(),
    currentScript: { src: script.src, getAttribute: (name: string) => attrs[name] ?? null },
    documentElement: { lang: 'uz-Latn' },
    createElement: (tag: string) => {
      const el = new El(tag, env);
      env.created.push(el);
      return el;
    },
    addEventListener(type: string, fn: Listener) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    },
  };
  env.doc = doc as unknown as Env['doc'];
  (doc as unknown as { body: El }).body = new El('body', env);
  class CSSStyleSheet {
    replaceSync() {}
  }
  const win: Env['win'] = { document: doc, URL, console: { error: env.error }, CSSStyleSheet };
  win.window = win;
  env.win = win;
  runInNewContext(source, win);
  return env;
}

const frames = (env: Env) => env.created.filter((el) => el.tag === 'iframe');
const panelOf = (env: Env) => env.created.find((el) => el.className === 'panel') as El;
const buttonOf = (env: Env) => env.created.find((el) => el.className === 'btn') as El;
const tabsOf = (env: Env) => env.created.filter((el) => el.attributes.get('role') === 'tab');

describe('загрузчик виджета для сайтов', () => {
  test('файл собран из исходника и укладывается в 15 КБ в сжатом виде', () => {
    expect(source).toBe(buildSiteWidget());
    expect(gzipSync(source).byteLength).toBeLessThanOrEqual(15 * 1024);
    // Тексты подставлены сборкой на трёх языках, исходник их не содержит.
    expect(source).toContain('"tabChat":"Чат"');
    expect(source).not.toContain('__HUB_TEXTS__');
  });

  test('неверный ключ или адрес скрипта не по https: виджет не включается', () => {
    expect(boot({ src: `${HUB}/widget/v1/site-widget.js`, key: 'bad' }).win.SmartupSiteWidget).toBeUndefined();
    expect(boot({ src: 'http://hub.smartup.example/widget/v1/site-widget.js', key: KEY }).win.SmartupSiteWidget).toBeUndefined();
  });

  test('кнопка в закрытом Shadow DOM; открытие показывает справку с ключом, чат грузится только по вкладке', () => {
    const env = boot({ src: `${HUB}/widget/v1/site-widget.js`, key: KEY });
    expect(env.win.SmartupSiteWidget).toBeDefined();
    expect(env.doc.body.children[0]?.shadow).not.toBeNull();
    expect(panelOf(env).hidden).toBe(true);
    buttonOf(env).click();
    expect(panelOf(env).hidden).toBe(false);
    expect(buttonOf(env).hidden).toBe(true);
    // Язык из атрибута lang страницы сайта (uz-Latn), ключ виджета в адресе.
    expect(frames(env).map((f) => f.src)).toEqual([`${HUB}/uz/embed/site-search?key=${KEY}`]);
    const chat = tabsOf(env)[1] as El;
    chat.click();
    expect(frames(env).map((f) => f.src)).toEqual([`${HUB}/uz/embed/site-search?key=${KEY}`, `${HUB}/uz/embed/site-chat?key=${KEY}`]);
    expect(frames(env)[0]?.hidden).toBe(true);
    expect(chat.attributes.get('aria-selected')).toBe('true');
  });

  test('Escape закрывает панель и возвращает кнопку; open("chat") открывает чат', () => {
    const env = boot({ src: `${HUB}/widget/v1/site-widget.js`, key: KEY, lang: 'en' });
    env.win.SmartupSiteWidget?.open('chat');
    expect(frames(env).map((f) => f.src)).toEqual([`${HUB}/en/embed/site-chat?key=${KEY}`]);
    for (const fn of env.doc.listeners.get('keydown') ?? []) fn({ key: 'Escape' });
    expect(panelOf(env).hidden).toBe(true);
    expect(buttonOf(env).hidden).toBe(false);
  });
});
