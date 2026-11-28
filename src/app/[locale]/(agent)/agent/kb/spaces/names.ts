import type { Locale } from '@/i18n/locales';

// Названия пространств и разделов хранятся в базе на трёх языках, как контент (решение 7 плана K0). Экран берёт язык
// страницы, затем русский (он обязателен), затем запасное значение.

export type Names = Partial<Record<Locale, string>>;

export function spaceName(names: Names, locale: Locale, fallback: string): string {
  return names[locale] ?? names.ru ?? fallback;
}

/**
 * Путь раздела от корня для текста варианта выбора: "Заказы / Возвраты" (проверка K0, F12, F14). Вложенность слышна
 * программе экранного доступа, разделы с одинаковым названием у разных родителей различимы. Разделы идут деревом.
 */
export function sectionPaths(sections: { sectionId: string; parentId: string | null }[], nameOf: (sectionId: string) => string): Map<string, string> {
  const paths = new Map<string, string>();
  for (const section of sections) {
    const parent = section.parentId ? paths.get(section.parentId) : undefined;
    paths.set(section.sectionId, parent ? `${parent} / ${nameOf(section.sectionId)}` : nameOf(section.sectionId));
  }
  return paths;
}
