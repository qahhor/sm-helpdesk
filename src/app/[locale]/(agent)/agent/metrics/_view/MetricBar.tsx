import { cn } from '@/ui/cn';

const colors = {
  teal: '[&::-webkit-progress-value]:bg-label-teal-fg [&::-moz-progress-bar]:bg-label-teal-fg',
  purple: '[&::-webkit-progress-value]:bg-label-purple-fg [&::-moz-progress-bar]:bg-label-purple-fg',
  primary: '[&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary',
  secondary: '[&::-webkit-progress-value]:bg-secondary-foreground [&::-moz-progress-bar]:bg-secondary-foreground',
  warning: '[&::-webkit-progress-value]:bg-warning [&::-moz-progress-bar]:bg-warning',
  success: '[&::-webkit-progress-value]:bg-success [&::-moz-progress-bar]:bg-success',
  link: '[&::-webkit-progress-value]:bg-link [&::-moz-progress-bar]:bg-link',
  muted: '[&::-webkit-progress-value]:bg-muted-foreground [&::-moz-progress-bar]:bg-muted-foreground',
};

// Значение уже есть в тексте рядом. В длинной разбивке по группам React может
// разбить SVG на фрагменты со встроенным стилем, который запрещает политика портала.
export function MetricBar({ percent, tone }: { percent: number; tone: keyof typeof colors }) {
  return (
    <progress
      aria-hidden="true"
      max={100}
      value={percent}
      className={cn(
        'w-full appearance-none overflow-hidden rounded-control bg-border [&::-webkit-progress-bar]:bg-border',
        tone === 'warning' ? 'h-2' : 'h-1.5',
        colors[tone],
      )}
    />
  );
}
