export const delayText = (minutes: number, t: (key: 'hours' | 'minutes', values: { n: number }) => string) =>
  [
    Math.floor(minutes / 60) ? t('hours', { n: Math.floor(minutes / 60) }) : '',
    minutes % 60 || !minutes ? t('minutes', { n: minutes % 60 }) : '',
  ]
    .filter(Boolean)
    .join(' ');
