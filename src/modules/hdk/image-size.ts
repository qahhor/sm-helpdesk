// Модуль hdk: ширина и высота изображения по первым байтам файла (веха K1, задача 4; ТЗ 18.8, строка 4385: width,
// height медиатеки). Только PNG, JPEG и WebP, которые принимает загрузка; без сторонних пакетов и без декодирования.
// Не разобралось: null (размеры остаются пустыми, изображение показывается как раньше).

export type ImageSize = { width: number; height: number };

/** Сколько первых байт нужно для разбора: маркер SOF у JPEG бывает после блоков EXIF. */
export const IMAGE_SIZE_HEAD_BYTES = 256 * 1024;

const valid = (width: number, height: number): ImageSize | null => (width >= 1 && height >= 1 && width <= 100_000 && height <= 100_000 ? { width, height } : null);

function png(bytes: Uint8Array, view: DataView): ImageSize | null {
  // Сигнатура, длина и имя первого блока IHDR, затем ширина и высота.
  if (bytes.length < 24 || view.getUint32(12) !== 0x49484452) return null;
  return valid(view.getUint32(16), view.getUint32(20));
}

function jpeg(bytes: Uint8Array, view: DataView): ImageSize | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Маркеры без длины: начало, конец и перезапуски.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = view.getUint16(at + 2);
    // SOF0-SOF15, кроме DHT (C4), JPG (C8) и DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return valid(view.getUint16(at + 7), view.getUint16(at + 5));
    if (marker === 0xda || length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function webp(bytes: Uint8Array, view: DataView): ImageSize | null {
  if (bytes.length < 30) return null;
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  if (chunk === 'VP8 ') {
    // Ключевой кадр: подпись 9d 01 2a, затем 14 бит ширины и высоты.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return valid(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    return valid((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8X') {
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return valid(width, height);
  }
  return null;
}

/** Размеры изображения по началу файла и типу, проверенному по содержимому. */
export function imageSize(bytes: Uint8Array, mime: string): ImageSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (mime === 'image/png') return png(bytes, view);
    if (mime === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 ? jpeg(bytes, view) : null;
    if (mime === 'image/webp') return String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP' ? webp(bytes, view) : null;
  } catch {
    return null;
  }
  return null;
}
