// Модуль hdk: коды отказа разбора файла импорта (HDK1 К2). Один список для разбора (transfer/*) и отчёта импорта
// (api/imports.ts): каждый код показывается своим текстом из agent.kb.imports.warnings, прочие сбои дают file_invalid.

export const TRANSFER_ERROR_CODES = [
  'article_text_limit',
  'article_block_limit',
  'input_size_limit',
  'openapi_invalid',
  'zip_invalid',
  'zip_no_markdown',
  'docx_invalid',
  'unsupported_input_type',
] as const;

export type TransferErrorCode = (typeof TRANSFER_ERROR_CODES)[number];

/** Отказ разбора файла импорта с кодом из TRANSFER_ERROR_CODES; message совпадает с кодом. */
export class TransferError extends Error {
  constructor(readonly code: TransferErrorCode) {
    super(code);
    this.name = 'TransferError';
  }
}

export const isTransferError = (error: unknown): error is TransferError => error instanceof TransferError;

/** Код для отчёта импорта: код отказа разбора или file_invalid для любого другого сбоя. */
export const importFailureCode = (error: unknown): TransferErrorCode | 'file_invalid' => (isTransferError(error) ? error.code : 'file_invalid');
