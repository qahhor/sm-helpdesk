// Текст вставки связанного решения в поле ответа (аудит удобства 06.12.2026, Р-14; UX8, решение 2): заголовок
// опубликованной версии статьи (relatedSolutionsFor ищет по kb_published) и ссылка отдельной строкой. Шаги решения
// не вставляются: клиент откроет их по ссылке в опубликованном виде.

export function solutionInsertText(title: string, url: string): string {
  const heading = title.trim();
  return heading === '' ? url : `${heading}\n${url}`;
}
