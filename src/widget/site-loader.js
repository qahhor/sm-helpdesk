// @ts-check
// Загрузчик виджета для сайтов (план EXT1-3, задача 5; решения 0341, 0342).
//
// Исходник без зависимостей и без сборщика. Команда pnpm widget:build подставляет тексты из messages/*.json
// (пространство widget.siteLoader), цвета и размеры из src/ui/tokens.css и пишет public/widget/v1/site-widget.js.
// pnpm check падает, если файл устарел. Бюджет 15 КБ проверяет модульный тест.
//
// Код вставки на сайте одной строкой:
//   <script src="https://<портал>/widget/v1/site-widget.js" data-key="<ключ виджета>" data-lang="ru" async></script>
// Адрес портала берётся из адреса самого скрипта, ключ выбирает виджет (его адреса сайтов, очередь, назначение).
// Что делает: плавающая кнопка и панель в закрытом Shadow DOM (стили сайта их не задевают), в панели две вкладки:
// "Справка" (поиск по открытой справке) и "Чат" (чат посетителя), обе страницы с адреса портала в iframe. Сообщений
// postMessage нет: загрузчик ничего не передаёт странице и ничего от неё не принимает. Встраивать страницы можно
// только сайтам виджета (frame-ancestors по ключу), чужой сайт получает пустую рамку.

(function () {
  'use strict';

  /** @type {Record<string, Record<string, string>>} */
  var TEXTS = /*__HUB_TEXTS__*/ {};
  /** @type {{ light: Record<string, string>, dark: Record<string, string>, sizes: Record<string, string> }} */
  var THEME = /*__HUB_THEME__*/ { light: {}, dark: {}, sizes: {} };

  var LOCALES = ['ru', 'uz', 'en'];
  var KEY = /^[0-9a-f]{32}$/;
  var TABS = ['site-search', 'site-chat'];

  /**
   * Адрес портала из адреса скрипта: https, http только для localhost и 127.0.0.1 (разработка). Иначе null.
   * @param {string} src
   * @returns {string | null}
   */
  function hubOriginOf(src) {
    try {
      var url = new URL(src);
      var loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) return null;
      return url.origin;
    } catch {
      return null;
    }
  }

  /** @returns {string} */
  function css() {
    /** @param {Record<string, string>} vars */
    var block = function (vars) {
      return Object.keys(vars)
        .map(function (name) {
          return '--' + name + ':' + vars[name] + ';';
        })
        .join('');
    };
    var s = THEME.sizes;
    return [
      ':host{all:initial;' + block(THEME.light) + '}',
      ':host([data-theme="dark"]){' + block(THEME.dark) + '}',
      '*{box-sizing:border-box;font-family:' + s.font + ';font-size:' + s.text + ';line-height:1.35}',
      '.btn{position:fixed;inset-block-end:16px;inset-inline-end:16px;z-index:2147483000;min-height:' + s.control +
        ';padding:0 16px;border:0;border-radius:' + s.chip + ';background:var(--pri);color:var(--on-pri);cursor:pointer;box-shadow:0 8px 24px var(--shadow)}',
      '.btn:hover{background:var(--pri-hover)}',
      'button:focus-visible{outline:2px solid var(--pri);outline-offset:2px}',
      '.panel{position:fixed;inset-block:0;inset-inline-end:0;z-index:2147483001;width:400px;max-width:100%;display:flex;flex-direction:column;background:var(--card);border-inline-start:1px solid var(--line);box-shadow:0 8px 24px var(--shadow)}',
      '.panel[hidden],.btn[hidden],iframe[hidden]{display:none}',
      '.bar{display:flex;align-items:center;gap:4px;padding:8px;border-block-end:1px solid var(--line)}',
      '.bar button{min-height:' + s.control + ';min-width:' + s.control + ';padding:0 12px;border:1px solid transparent;border-radius:' + s.radius +
        ';background:transparent;color:var(--ink2);cursor:pointer}',
      '.bar button[aria-selected="true"]{border-color:var(--line);color:var(--ink);font-weight:600}',
      '.bar .close{margin-inline-start:auto;color:var(--ink)}',
      '.panel iframe{display:block;flex:1;width:100%;border:0;background:var(--card)}',
      '@media (max-width:' + s.tablet + '){.panel{width:100%;border:0}}',
      // Открытие панели (идеи Crisp, CR-6; план U2, шаг U2-9): 200 мс, быстрый старт и мягкая посадка; при
      // "меньше движения" без анимации.
      '.panel:not([hidden]){animation:hub-in .2s cubic-bezier(.2,.8,.2,1)}',
      '@keyframes hub-in{from{opacity:0;transform:scale(.98)}}',
      '@media (prefers-reduced-motion:reduce){.panel:not([hidden]){animation:none}}',
    ].join('\n');
  }

  /**
   * @param {Window & typeof globalThis} win
   * @param {{ hubOrigin: string, key: string, locale: string, theme: string }} config
   */
  function install(win, config) {
    var doc = win.document;
    /** @param {string} key */
    function t(key) {
      return (TEXTS[config.locale] && TEXTS[config.locale][key]) || (TEXTS.ru && TEXTS.ru[key]) || key;
    }
    /** @param {string} tag @param {string} [className] @param {string} [text] */
    function el(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }

    var host = el('div');
    host.setAttribute('data-smartup-site-widget', '');
    host.setAttribute('data-theme', config.theme === 'dark' ? 'dark' : 'light');
    var root = host.attachShadow({ mode: 'closed' });
    var shadow = /** @type {ShadowRoot & { adoptedStyleSheets?: CSSStyleSheet[] }} */ (root);
    if (typeof win.CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
      var sheet = new win.CSSStyleSheet();
      sheet.replaceSync(css());
      shadow.adoptedStyleSheets = [sheet];
    } else {
      root.appendChild(el('style', '', css()));
    }

    var button = /** @type {HTMLButtonElement} */ (el('button', 'btn', t('button')));
    button.type = 'button';
    var panel = el('div', 'panel');
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', t('panelTitle'));
    var bar = el('div', 'bar');
    bar.setAttribute('role', 'tablist');
    panel.appendChild(bar);
    /** @type {Record<string, HTMLButtonElement>} */
    var tabs = {};
    /** @type {Record<string, HTMLIFrameElement>} */
    var frames = {};
    var current = '';
    /** @type {Element | null} */
    var returnFocus = null;

    /** @param {string} mode */
    function select(mode) {
      current = mode;
      for (var i = 0; i < TABS.length; i++) {
        var name = TABS[i];
        tabs[name].setAttribute('aria-selected', String(name === mode));
        tabs[name].tabIndex = name === mode ? 0 : -1;
        if (frames[name]) frames[name].hidden = name !== mode;
      }
      // Страница грузится при первом выборе вкладки: чат не открывается, пока посетитель его не попросил.
      if (!frames[mode]) {
        var frame = /** @type {HTMLIFrameElement} */ (el('iframe'));
        frame.title = t(mode === 'site-chat' ? 'tabChat' : 'tabHelp');
        frame.referrerPolicy = 'strict-origin';
        // Голосовое в чате после передачи сотруднику (VC1-4, решение 0444): микрофон только рамке чата.
        if (mode === 'site-chat') frame.allow = 'microphone';
        frame.src = config.hubOrigin + '/' + config.locale + '/embed/' + mode + '?key=' + config.key;
        frames[mode] = frame;
        panel.appendChild(frame);
      }
    }

    for (var i = 0; i < TABS.length; i++) {
      (function (mode) {
        var tab = /** @type {HTMLButtonElement} */ (el('button', '', t(mode === 'site-chat' ? 'tabChat' : 'tabHelp')));
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.addEventListener('click', function () {
          select(mode);
        });
        tabs[mode] = tab;
        bar.appendChild(tab);
      })(TABS[i]);
    }
    // Стрелки переключают вкладки (образец вкладок WAI-ARIA).
    bar.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      var next = TABS[(TABS.indexOf(current) + 1) % TABS.length];
      select(next);
      tabs[next].focus();
    });
    var closer = /** @type {HTMLButtonElement} */ (el('button', 'close', '×'));
    closer.type = 'button';
    closer.setAttribute('aria-label', t('close'));
    closer.addEventListener('click', close);
    bar.appendChild(closer);

    /** @param {string} [mode] */
    function open(mode) {
      if (panel.hidden) returnFocus = doc.activeElement;
      select(mode === 'site-chat' || mode === 'chat' ? 'site-chat' : current || 'site-search');
      panel.hidden = false;
      button.hidden = true;
      tabs[current].focus();
    }

    function close() {
      if (panel.hidden) return;
      panel.hidden = true;
      button.hidden = false;
      var target = /** @type {HTMLElement | null} */ (returnFocus);
      returnFocus = null;
      if (target && typeof target.focus === 'function') target.focus();
      else button.focus();
    }

    button.addEventListener('click', function () {
      open();
    });
    doc.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') close();
    });
    root.appendChild(button);
    root.appendChild(panel);
    doc.body.appendChild(host);
    return {
      open: function (/** @type {unknown} */ mode) {
        open(mode === 'chat' ? 'chat' : undefined);
      },
      close: close,
    };
  }

  var script = /** @type {HTMLScriptElement | null} */ (document.currentScript);
  var target = /** @type {Window & typeof globalThis & { SmartupSiteWidget?: unknown }} */ (window);
  if (!script || target.SmartupSiteWidget) return;
  var hubOrigin = hubOriginOf(script.src);
  var key = script.getAttribute('data-key') || '';
  if (!hubOrigin || !KEY.test(key)) {
    if (target.console) target.console.error('Smartup site widget: data-key or script address is invalid');
    return;
  }
  var lang = script.getAttribute('data-lang') || document.documentElement.lang.slice(0, 2);
  var config = { hubOrigin: hubOrigin, key: key, locale: LOCALES.indexOf(lang) >= 0 ? lang : 'ru', theme: script.getAttribute('data-theme') || 'light' };
  var start = function () {
    target.SmartupSiteWidget = install(target, config);
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
