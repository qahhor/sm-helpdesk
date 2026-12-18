// Наличие запасного перевода не делает выпуск готовым на выбранном языке.
export function languageSummary(total: number, hasTitle: boolean, translated: number) {
  return { ready: hasTitle && total > 0 && translated === total, missing: total - translated };
}
