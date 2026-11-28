import type { Locale } from '@/i18n/locales';

// Названия пространств и разделов хранятся в базе на трёх языках, как контент (решение 7 плана K0). Экран берёт язык
// страницы, затем русский (он обязателен), затем запасное значение.

export type Names = Partial<Record<Locale, string>>;

export function spaceName(names: Names, locale: Locale, fallback: string): string {
  return names[locale] ?? names.ru ?? fallback;
}
