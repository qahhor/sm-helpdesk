import { mergeAttributes, Node } from '@tiptap/core';

// Узел повторно используемого блока для редактора Tiptap (веха K1, задача 6; решение 0206). Узел задаёт поток Г;
// поток А (задача 1) подключает его в createSolutionExtensions (extensions.ts), команду "/" и кнопку панели. Узел
// атомарный и без содержимого: в документе только { id, blockId }, текст блока редактор показывает заставкой с
// названием (renderHTML) или представлением узла потока А, а читатели получают подставленный текст из копии.
// Устойчивый идентификатор attrs.id ставит общее расширение StableIds, как у других блоков.

export const ReusableBlock = Node.create({
  name: 'reusableBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      blockId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-block-id'),
        renderHTML: (attributes) => ({ 'data-block-id': attributes.blockId }),
      },
    };
  },
  parseHTML() {
    // Из вставки узел не создаётся: блок вставляет только выбор блока в редакторе (вредная вставка не подделает его).
    return [];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-reusable-block': '', class: 'doc-reusable-block' }, HTMLAttributes)];
  },
});
