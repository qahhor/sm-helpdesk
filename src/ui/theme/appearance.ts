// Kernel задаёт палитры независимо для двух режимов. Храним только выбор оформления устройства.
export const OPTIONS = {
  lightPalette: ['default', 'soft', 'reading'],
  darkPalette: ['default', 'dimmed', 'ocean'],
  uiSize: ['-2', '-1', '0', '1', '2'],
} as const;

export type Setting = keyof typeof OPTIONS;
export type AppearanceLabels = Record<'palette' | 'default' | 'soft' | 'reading' | 'dimmed' | 'ocean' | 'size', string>;

export function setAppearance(setting: Setting, value: string): void {
  if (!(OPTIONS[setting] as readonly string[]).includes(value)) return;
  document.documentElement.dataset[setting] = value;
  try {
    localStorage.setItem('hub:ui:' + setting, value);
  } catch {
    // В приватном окне настройка действует до закрытия страницы.
  }
}

// В head выполняется до отрисовки страницы. Источник кода и список значений известны при сборке.
export const APPEARANCE_SCRIPT =
  `var o=${JSON.stringify(OPTIONS)};Object.keys(o).forEach(function(k){` +
  "var v=localStorage.getItem('hub:ui:'+k);if(o[k].indexOf(v)!==-1)document.documentElement.dataset[k]=v;});";
