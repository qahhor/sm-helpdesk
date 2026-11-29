import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { CODE_TEXT_MAX, DOC_IMAGES_MAX, DOC_TEXT_MAX_BYTES, docMeasures, MAX_BLOCKS, TEXT_NODE_MAX } from '@/modules/hdk/api/doc-rules';

// Пределы документа при вставке (веха K1, задача 1; KB-59; план K1, решение 3). Схема документа на сервере отклоняет
// документ больше 200 КБ текста, 60 изображений или 400 блоков: такой документ не сохранился бы ни разу, а автор не
// понял бы почему. Поэтому вставка, после которой документ вышел бы за предел, не применяется целиком, и редактор
// говорит об этом. Набор текста с клавиатуры не проверяется: его держит схема на сервере.

export const pasteLimitsKey = new PluginKey('pasteLimits');

export function pasteLimits(onRefused: () => void) {
  return Extension.create({
    name: 'pasteLimits',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: pasteLimitsKey,
          filterTransaction(tr) {
            if (!tr.docChanged || tr.getMeta('uiEvent') !== 'paste') return true;
            const blocks = tr.doc.toJSON().content ?? [];
            const { textBytes, images } = docMeasures({ blocks });
            let longText = false;
            tr.doc.descendants((node, _pos, parent) => {
              if (node.isText && (node.text?.length ?? 0) > (parent?.type.name === 'codeBlock' ? CODE_TEXT_MAX : TEXT_NODE_MAX)) longText = true;
              return !longText;
            });
            if (!longText && blocks.length <= MAX_BLOCKS && textBytes <= DOC_TEXT_MAX_BYTES && images <= DOC_IMAGES_MAX) return true;
            queueMicrotask(onRefused);
            return false;
          },
        }),
      ];
    },
  });
}
