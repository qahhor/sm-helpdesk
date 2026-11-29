import { MEDIA_MAX_BYTES, FILE_MIMES, type FileMime } from '@/modules/hdk/api/constants';
import { DOC_IMAGES_MAX } from '@/modules/hdk/api/doc-rules';

// Рисунки data: из вставки (веха K1, задача 1; K-T6; план K1, решение 16). Вставка (word-paste.ts) вынимает их из HTML
// до разбора по схеме редактора, здесь они становятся файлами, которые страница загружает тем же путём, что и снимок:
// ссылка на загрузку в карантин, антивирус, проверка типа, потом в документ встаёт только ссылка на файл. Узлом
// изображения рисунок data: не становится никогда. Только PNG, JPEG и WebP (как у загрузки файлом), до 5 МБ, и не
// больше 60 изображений в документе; остальное считается невставленным, автор видит число и загружает файлом.
// Адреса других сайтов не скачиваются ни здесь, ни на сервере: их вставка отбрасывает.

const DATA_URL = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/]+={0,2})$/;

export type PastedImagesPlan = { files: File[]; refused: number };

function toFile(url: string, index: number): File | null {
  const found = DATA_URL.exec(url.replace(/\s+/g, ''));
  if (!found) return null;
  const mime = found[1]!;
  if (!(FILE_MIMES as readonly string[]).includes(mime)) return null;
  const base64 = found[2]!;
  // Размер по длине base64 до раскодирования: большой рисунок не разворачивается в память.
  if (Math.floor((base64.length * 3) / 4) - (base64.match(/=+$/)?.[0].length ?? 0) > MEDIA_MAX_BYTES) return null;
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  if (binary.length === 0 || binary.length > MEDIA_MAX_BYTES) return null;
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const extension = (mime as FileMime) === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length);
  return new File([bytes], `pasted-${index + 1}.${extension}`, { type: mime });
}

/** Файлы для загрузки из рисунков data:; existing: изображений уже в документе. */
export function planPastedImages(dataUrls: readonly string[], existing: number): PastedImagesPlan {
  const files: File[] = [];
  let refused = 0;
  for (const [index, url] of dataUrls.entries()) {
    const file = existing + files.length < DOC_IMAGES_MAX ? toFile(url, index) : null;
    if (file) files.push(file);
    else refused += 1;
  }
  return { files, refused };
}
