import { Extension } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

// Ручка блока (план HDK3, А4): у любого блока верхнего уровня под указателем слева появляется ручка, за неё блок
// перетаскивается. Прежде ручка была только у шага, она осталась в его виде. Перенос делает сам ProseMirror: ручка
// выделяет блок и отдаёт ему срез, поэтому идентификаторы, отмена и занятые соавтором блоки работают как раньше.
// Ручка только для мыши и скрыта от программ экранного доступа: с клавиатуры блок переносит Alt+Shift+стрелка.

const KEY = new PluginKey('blockHandle');
const DOTS = 'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01';

/** Блок верхнего уровня на высоте указателя. */
function blockAt(view: EditorView, y: number): { pos: number; dom: HTMLElement } | null {
  let found: { pos: number; dom: HTMLElement } | null = null;
  view.state.doc.forEach((node, offset) => {
    if (found || node.type.name === 'step') return;
    const dom = view.nodeDOM(offset);
    if (!(dom instanceof HTMLElement)) return;
    const box = dom.getBoundingClientRect();
    if (y >= box.top && y <= box.bottom) found = { pos: offset, dom };
  });
  return found;
}

function handleElement(): HTMLElement {
  const handle = document.createElement('div');
  handle.className = 'doc-block-handle';
  handle.draggable = true;
  handle.setAttribute('aria-hidden', 'true');
  handle.dataset.testid = 'block-handle';
  handle.hidden = true;
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', DOTS);
  icon.append(path);
  handle.append(icon);
  return handle;
}

export const BlockHandle = Extension.create({
  name: 'blockHandle',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: KEY,
        view(view) {
          const host = view.dom.parentElement;
          const handle = handleElement();
          let pos: number | null = null;
          const hide = () => {
            handle.hidden = true;
            pos = null;
          };
          const move = (event: MouseEvent) => {
            if (event.target instanceof Node && handle.contains(event.target)) return;
            const block = view.editable ? blockAt(view, event.clientY) : null;
            if (!block) return hide();
            pos = block.pos;
            handle.hidden = false;
            // Положение через CSSOM: атрибут style в разметке запрещает CSP.
            const box = handle.offsetParent?.getBoundingClientRect();
            handle.style.top = `${block.dom.getBoundingClientRect().top - (box?.top ?? 0)}px`;
          };
          const select = () => {
            if (pos === null || pos >= view.state.doc.content.size) return false;
            view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
            return true;
          };
          const start = (event: DragEvent) => {
            if (!event.dataTransfer || !select()) return event.preventDefault();
            const slice = view.state.selection.content();
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', view.state.selection.content().content.textBetween(0, slice.content.size, '\n'));
            const dom = pos === null ? null : view.nodeDOM(pos);
            if (dom instanceof HTMLElement) event.dataTransfer.setDragImage(dom, 0, 0);
            // Договор ProseMirror: срез и признак переноса читает его обработчик drop.
            view.dragging = { slice, move: true };
          };
          const end = () => {
            view.dragging = null;
            hide();
          };
          const click = () => {
            select();
            view.focus();
          };
          host?.append(handle);
          host?.addEventListener('mousemove', move);
          host?.addEventListener('mouseleave', hide);
          handle.addEventListener('dragstart', start);
          handle.addEventListener('dragend', end);
          handle.addEventListener('click', click);
          return {
            update: (_, previous) => {
              if (previous.doc !== view.state.doc) hide();
            },
            destroy: () => {
              host?.removeEventListener('mousemove', move);
              host?.removeEventListener('mouseleave', hide);
              handle.remove();
            },
          };
        },
      }),
    ];
  },
});
