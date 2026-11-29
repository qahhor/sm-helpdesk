import { scanText } from '@/modules/hdc/pref';
import { findInText } from '../checks';
import { type OcrBox, type OcrFinding, OCR_FINDING_KINDS, OCR_FINDINGS_MAX, type OcrFindingKind } from '../pref';
import type { OcrResult, OcrWord } from './types';

// Модуль hdk: находки персональных данных по словам снимка (веха K1, задача 8; UX-W-18; решение 0208). Строка снимка
// проходит тот же findInText, что текст статьи (телефон, почта, ИНН, ПИНФЛ); фамилии по словарю не ищутся. Итог это
// только вид находки и прямоугольник слов в долях стороны снимка: распознанный текст здесь и остаётся.

const PII = new Set<string>(OCR_FINDING_KINDS);
const round = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;

function boxOf(words: readonly OcrWord[], size: { width: number; height: number }): OcrBox {
  const x1 = Math.min(...words.map((w) => w.box.x));
  const y1 = Math.min(...words.map((w) => w.box.y));
  const x2 = Math.max(...words.map((w) => w.box.x + w.box.w));
  const y2 = Math.max(...words.map((w) => w.box.y + w.box.h));
  const x = round(x1 / size.width);
  const y = round(y1 / size.height);
  return {
    x,
    y,
    w: round(Math.min(1 - x, (x2 - x1) / size.width)),
    h: round(Math.min(1 - y, (y2 - y1) / size.height)),
  };
}

/** Находки снимка: по строкам, слова строки через пробел, прямоугольник по словам совпадения. */
export function ocrFindings(result: OcrResult): OcrFinding[] {
  if (result.width < 1 || result.height < 1) return [];
  const lines = new Map<number, OcrWord[]>();
  for (const word of result.words) {
    if (word.text.trim() === '') continue;
    lines.set(word.line, [...(lines.get(word.line) ?? []), word]);
  }
  const findings: OcrFinding[] = [];
  for (const words of lines.values()) {
    // Слово нормализуется отдельно: смещения совпадения в строке те же, что в тексте для проверки.
    const parts = words.map((word) => scanText(word.text));
    const spans: [number, number][] = [];
    let text = '';
    for (const part of parts) {
      if (text !== '') text += ' ';
      spans.push([text.length, text.length + part.length]);
      text += part;
    }
    let from = 0;
    for (const hit of findInText(text)) {
      if (!PII.has(hit.kind)) continue;
      const start = text.indexOf(hit.text, from);
      if (start < 0) continue;
      const end = start + hit.text.length;
      from = end;
      const covered = words.filter((_, i) => spans[i]![0] < end && spans[i]![1] > start);
      if (covered.length > 0)
        findings.push({
          kind: hit.kind as OcrFindingKind,
          box: boxOf(covered, result),
        });
      if (findings.length >= OCR_FINDINGS_MAX) return findings;
    }
  }
  return findings;
}
