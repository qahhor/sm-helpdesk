// Подписи новых блоков редактора, команды "/" и вставки (веха K1, задача 1). Строки в messages/*.json, пространства
// agent.kb.blocks и agent.kb.paste; страница собирает их этой функцией и передаёт редактору готовыми строками (функции
// не переходят из серверной страницы в клиентский компонент, поэтому числа подставляет редактор по образцу {count}).

const KEYWORD_KEYS = ['step', 'calloutWarning', 'calloutInfo', 'table', 'image', 'video', 'codeBlock', 'details', 'articleLink', 'reusableBlock', 'tabs', 'columns'] as const;
const BLOCK_KEYS = [
  'codeBlock',
  'details',
  'video',
  'videoPrompt',
  'videoInvalid',
  'articleLink',
  'articleLinkPrompt',
  'articleLinkInvalid',
  'articleLinkLabel',
  'reusableBlock',
  'reusableOpen',
  'caption',
  'captionPrompt',
  // DOC1-1 (решение 0490): язык и подпись кода.
  'codeSettings',
  'codeLanguagePrompt',
  'codeTitlePrompt',
  'codeLanguageInvalid',
  'slashMenu',
  'slashEmpty',
  // EXT1-4b: вкладки и колонки.
  'tabs',
  'columns',
  'addTab',
  'removeTab',
  'tabTitle',
] as const;
type PasteLabel = 'pasteDropped' | 'pasteTooLarge' | 'pasteUploading' | 'pasteFailed';

export type EditorBlockLabels = Record<(typeof BLOCK_KEYS)[number] | PasteLabel, string> & {
  keywords: Record<(typeof KEYWORD_KEYS)[number], string>;
};

type BlockKey = (typeof BLOCK_KEYS)[number] | `keywords.${(typeof KEYWORD_KEYS)[number]}`;
type PasteKey = 'dropped' | 'tooLarge' | 'uploading' | 'failed';

/** Подписи из переводов: blocks для agent.kb.blocks, paste для agent.kb.paste. */
export function editorBlockLabels(blocks: (key: BlockKey) => string, paste: (key: PasteKey) => string): EditorBlockLabels {
  const labels = Object.fromEntries(BLOCK_KEYS.map((key) => [key, blocks(key)])) as Record<(typeof BLOCK_KEYS)[number], string>;
  const keywords = Object.fromEntries(KEYWORD_KEYS.map((key) => [key, blocks(`keywords.${key}`)])) as EditorBlockLabels['keywords'];
  return {
    ...labels,
    keywords,
    pasteDropped: paste('dropped'),
    pasteTooLarge: paste('tooLarge'),
    pasteUploading: paste('uploading'),
    pasteFailed: paste('failed'),
  };
}
