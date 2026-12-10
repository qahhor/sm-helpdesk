import { hasUzCyrillic, toReformUzLatin, uzCyrillicToLatin } from '@/lib/uz-latin';

// Текст запроса для вектора (план IMP1, решение 4): статьи справки на узбекском написаны латиницей новой записи
// (õ, ğ, ş, ç), поэтому запрос с узбекской кириллицей (ў, қ, ғ, ҳ) переводится в ту же запись до векторизации.
// Тексты статей для векторов не меняются: пересчитывать векторы на сервере не нужно. Латиница и русский текст идут
// как есть. Чистая функция без зависимостей сервера.

export function embeddingQueryText(text: string): string {
  return hasUzCyrillic(text) ? toReformUzLatin(uzCyrillicToLatin(text)) : text;
}
