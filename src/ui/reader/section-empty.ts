// Раздел справки пуст для читателя: ни статей, ни подразделов, которые он видит (HDK1 У11). Тогда страница показывает
// пустой экран без "0 статей" и без выгрузки.
export function sectionIsEmpty(section: { articles: readonly unknown[]; children: readonly unknown[] }): boolean {
  return section.articles.length === 0 && section.children.length === 0;
}
