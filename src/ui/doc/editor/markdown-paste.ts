import type { EditorView } from '@tiptap/pm/view';

// Вставка Markdown (план HDK3, А4): текст с разметкой Markdown из буфера становится блоками. Разбор общий с импортом
// файлов и загружается при первой такой вставке, в первый экран редактора он не входит. Готовый HTML вставляет сам
// редактор той же дорогой, что любую вставку: очистка, закрытая схема, пределы документа.
//
// Не вмешиваемся, если в буфере есть разметка HTML (её вставляет обычная дорога; исключение - редакторы кода, которые
// кладут рядом раскрашенный HTML), если курсор стоит в блоке кода и если автор вставляет без оформления (Shift).

/** Признак дешевле полного разбора: без единого знака разметки разборщик не загружаем. */
const HINT = /[#`|\]*]|^\s{0,3}(?:[-+]|\d{1,3}[.)])\s/m;
const TEXT_MAX = 200_000;

export function markdownFrom(event: ClipboardEvent): string | null {
  const data = event.clipboardData;
  if (!data || data.files.length > 0) return null;
  const types = [...data.types];
  if (types.includes('text/html') && !types.includes('vscode-editor-data')) return null;
  const text = data.getData('text/plain');
  return text.length <= TEXT_MAX && HINT.test(text) ? text : null;
}

/** true: вставку взяли на себя. Текст, который Markdown не оказался, вставляется как обычный. */
export function pasteMarkdown(view: EditorView, event: ClipboardEvent, plain: boolean): boolean {
  if (plain || view.state.selection.$from.parent.type.spec.code) return false;
  const text = markdownFrom(event);
  if (text === null) return false;
  void import('@/modules/hdk/api/markdown-html')
    .then(({ looksLikeMarkdown, markdownHtml }) => {
      if (view.isDestroyed) return;
      if (looksLikeMarkdown(text)) view.pasteHTML(markdownHtml(text));
      else view.pasteText(text);
    })
    // Разборщик не загрузился (оборвалась сеть, вышла новая сборка): текст автора не теряется.
    .catch(() => !view.isDestroyed && view.pasteText(text));
  return true;
}
