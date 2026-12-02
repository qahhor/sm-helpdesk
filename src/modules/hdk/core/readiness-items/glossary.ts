import 'server-only';
import { glossaryInDoc } from '../../glossary-match';
import { glossaryTermsTx } from '../glossary';
import type { ReadinessItem } from './index';
import { docLocalesTx } from './media-alt';

// Пункт готовности "термины по глоссарию" (веха K5, поток Б, задача 6; UX-W-15, решения 9 и 10 плана K5, решение
// 0241). Невыполнен, если в тексте версии есть запрещённый вариант глоссария языка версии (glossaryInDoc, задача 0):
// блок кода, текст с отметкой code, адреса ссылок и адреса в тексте не ищутся. Пункт предупреждает и публикацию не
// закрывает (решение 10): найденные варианты подсвечены в редакторе с заменой одним нажатием.
//
// Ищется только текст документа, как подсветка в редакторе; заголовок статьи не ищется (решение 0241). Язык версии в
// пункт не передаётся (перечень задачи 0): он находится по документу среди версий статьи, как у пункта описаний
// изображений. Документ без блоков пункт выполняет, не обращаясь к базе.

export const glossaryItem: ReadinessItem = {
  key: 'glossary',
  check: async (tx, { article, doc }) => {
    if (doc.blocks.length === 0) return { ok: true, blocking: false };
    const terms = await glossaryTermsTx(tx);
    if (terms.length === 0) return { ok: true, blocking: false };
    const locales = await docLocalesTx(tx, article, doc);
    // Подписи и названия видео редактор не подсвечивает: пункт о них не предупреждает (решение 0244, U-M2).
    const ok = locales.every((locale) => glossaryInDoc(doc, locale, terms, { media: false }).length === 0);
    return { ok, blocking: false };
  },
};
