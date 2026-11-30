import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

// Клавиша сразу после щелчка. Chromium ставит курсор по щелчку сразу, а редактору сообщает об этом событием
// selectionchange отдельной задачей; события ввода он обрабатывает раньше других задач. Когда страница занята (долгая
// задача) или события приходят подряд, клавиша обгоняет selectionchange своего щелчка: ProseMirror ещё держит прежнее
// выделение, и клавиши, которые он обрабатывает сам (Enter, Backspace, Delete, Tab, сочетания), правят документ на
// старом месте. У только что открытого редактора это начало документа: Enter делил первый заголовок, а не абзац, по
// которому щёлкнули. Сам ProseMirror перед клавишей дочитывает только уже отложенные правки (forceFlush).
//
// Перед обработкой клавиши редактор доставляет selectionchange сам: ProseMirror читает выделение документа тем же
// путём, что и по событию браузера. Если оно уже прочитано, ничего не меняется; настоящее событие, пришедшее позже,
// тоже. Набор через способ ввода (IME, экранная клавиатура, код клавиши 229) не трогается: там ProseMirror клавиши
// пропускает.
//
// Обработчик стоит в handleDOMEvents: они вызываются раньше handleKeyDown любого расширения (команда "/", сочетания
// клавиш), порядок расширений роли не играет.

export const pendingSelectionKey = new PluginKey('pendingSelection');

type KeyView = { composing: boolean; dom: { ownerDocument: Pick<Document, 'dispatchEvent'> } };

/** Перед клавишей: дочитать место курсора из документа. Клавишу не забирает. */
export function syncSelectionBeforeKey(view: KeyView, event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): false {
  if (!view.composing && !event.isComposing && event.keyCode !== 229) view.dom.ownerDocument.dispatchEvent(new Event('selectionchange'));
  return false;
}

export const PendingSelection = Extension.create({
  name: 'pendingSelection',
  addProseMirrorPlugins() {
    return [new Plugin({ key: pendingSelectionKey, props: { handleDOMEvents: { keydown: syncSelectionBeforeKey } } })];
  },
});
