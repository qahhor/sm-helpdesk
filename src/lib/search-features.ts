import type { PaletteKind } from './palette';

/** Независимые переключатели сборки. Новые поля индекса включаются отдельно после смены псевдонимов. */
export const searchFeatures = {
  keyboard: true,
  soundex: true,
  pickers: true,
  palette: true,
  disabledGroups: [] as PaletteKind[],
};
