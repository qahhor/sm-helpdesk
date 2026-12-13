// Правила документа решения без библиотеки Zod: их берёт редактор в браузере (план M5, задача 1).
export {
  ARTICLE_LINK_MAX,
  BLOCK_ID,
  CAPTION_MAX,
  CODE_LANGUAGES,
  CODE_TEXT_MAX,
  CODE_TITLE_MAX,
  codeLanguageOf,
  type CodeLanguage,
  DOC_IMAGES_MAX,
  DOC_TEXT_MAX_BYTES,
  docMeasures,
  stripInvisible,
  TEXT_NODE_MAX,
  VIDEO_PROVIDERS,
  type VideoProvider,
  BLOCK_TYPES,
  CALLOUT_TONES,
  FILE_ID,
  HEADING_LEVELS,
  ID_NODE_TYPES,
  isAllowedHref,
  isFileId,
  MARK_TYPES,
  MAX_BLOCKS,
  // EXT1-4b: пределы вкладок и колонок.
  COLUMNS_MAX,
  COLUMNS_MIN,
  TAB_TITLE_MAX,
  TABS_MAX,
  TABS_MIN,
} from '../doc-rules';
// Веха K1, задача 1: разбор ссылки на видео без запросов в сеть (KB-37).
export { parseVideoUrl, videoEmbedUrl, videoPageUrl } from '../video';
// План IMP2, решение 7: читаемые якоря заголовков для отрисовки, оглавления и ссылки на раздел (без базы).
export { headingAnchors, headingText, legacyHeadingAnchor } from '../heading-anchors';
