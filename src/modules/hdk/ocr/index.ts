import 'server-only';
import { env } from '@/env';
import { createStubOcrEngine } from './stub';
import type { OcrEngine } from './types';

// Выбор движка распознавания по окружению (веха K1, задача 8; решение 0208): OCR=stub и OCR_STUB_DIR для тестов,
// иначе проверка выключена (null: задача kb.ocr ставит снимку skipped). Настоящий движок появится после ответа
// владельца на вопрос 3 плана K1, без смены интерфейса.

let override: OcrEngine | null | undefined;
let real: OcrEngine | null | undefined;

export function getOcrEngine(): OcrEngine | null {
  if (override !== undefined) return override;
  return (real ??= env.OCR === 'stub' ? createStubOcrEngine(env.OCR_STUB_DIR) : null);
}

/** Тесты подменяют движок; null выключает проверку, undefined возвращает выбор по окружению. */
export function setOcrEngineForTests(engine: OcrEngine | null | undefined): void {
  override = engine;
}

export type { OcrEngine, OcrResult, OcrWord } from './types';
