import { Extension } from '@tiptap/core';
import { DOMSerializer, type Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';

// Своя копия внутри редактора (проверка K1-K2, F11 и F13). Раньше своей считалась любая вставка с меткой data-pm-slice,
// а её может поставить и чужая страница: такая вставка проносила изображение с любым fileId и сворачиваемый блок. А
// узлы без текста (повторный блок, ссылка на статью, видео) из вставки не разбираются вовсе, поэтому вырезать и
// вставить их внутри редактора значило потерять.
//
// Теперь копирование и вырезание метят HTML случайным ключом этой страницы (data-hub-copy, 128 бит). Вставка с ключом
// последней копии вставляет сам срез ProseMirror, с узлами без текста; вставка с ключом одной из недавних копий этого
// браузера (другая вкладка) разбирается как своя разметка, по data-атрибутам; всё остальное, в том числе с поддельной
// меткой data-pm-slice, проходит ту же очистку, что внешний HTML. Документ после вставки всё равно проверяет сервер.

const ATTRIBUTE = 'data-hub-copy';
const KEY = /data-hub-copy="([0-9a-f]{32})"/;
const STORAGE = 'hub:editor-copy-keys';
const KEPT = 20;

let last: { key: string; slice: Slice } | null = null;

function newKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function storedKeys(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function remember(key: string) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify([key, ...storedKeys()].slice(0, KEPT)));
  } catch {
    // Хранилище браузера недоступно: своей останется только копия этой вкладки.
  }
}

const keyOf = (html: string): string | null => KEY.exec(html)?.[1] ?? null;

/** Вставка из этого редактора или недавней копии этого браузера: ключ копии совпал. */
export function isOwnCopy(html: string): boolean {
  const key = keyOf(html);
  return key !== null && (last?.key === key || storedKeys().includes(key));
}

/** Срез последней копии этой вкладки, если вставляется именно она. */
function ownSlice(html: string): Slice | null {
  const key = keyOf(html);
  return key !== null && last?.key === key ? last.slice : null;
}

export const InternalCopy = Extension.create({
  name: 'internalCopy',
  addProseMirrorPlugins() {
    const schema = this.editor.schema;
    const base = DOMSerializer.fromSchema(schema);
    let pending: string | null = null;
    // Тот же разбор в HTML, что у ProseMirror; верхние элементы копии получают ключ.
    const serializer = Object.create(base) as DOMSerializer;
    serializer.serializeFragment = (fragment, options, target) => {
      const result = base.serializeFragment(fragment, options, target);
      if (pending) for (const child of Array.from(result.childNodes)) if (child instanceof Element) child.setAttribute(ATTRIBUTE, pending);
      return result;
    };
    return [
      new Plugin({
        key: new PluginKey('internalCopy'),
        props: {
          transformCopied(slice) {
            const key = newKey();
            pending = key;
            last = { key, slice };
            remember(key);
            return slice;
          },
          clipboardSerializer: serializer,
          handlePaste(view, event) {
            const slice = ownSlice(event.clipboardData?.getData('text/html') ?? '');
            // Срез другого редактора страницы (другая схема) вставляется разбором HTML.
            if (!slice || (slice.content.firstChild && slice.content.firstChild.type.schema !== view.state.schema)) return false;
            view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
            return true;
          },
        },
      }),
    ];
  },
});
