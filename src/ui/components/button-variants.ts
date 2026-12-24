import { cva } from 'class-variance-authority';

// Классы кнопки отдельно от самой кнопки: экран ошибки корневой раскладки (global-error.tsx) берёт только их, без Slot
// из radix-ui. Next.js кладёт этот экран отдельным чанком на каждую страницу, и Slot в нём дублировался бы рядом с общим
// чанком (план TQ1; решение 0390, раздел Д).
export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-semibold outline-none ' +
    'motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ' +
    'enabled:cursor-pointer disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
  {
    variants: {
      variant: {
        primary: 'shadow-field bg-primary text-primary-foreground enabled:active:bg-primary-hover hover:bg-primary-hover',
        secondary: 'shadow-field active:bg-selected active:text-selected-foreground border border-input bg-card text-foreground hover:bg-card-soft hover:border-ring',
        ghost: 'text-foreground hover:bg-accent active:bg-selected active:text-selected-foreground',
        danger: 'border border-destructive bg-destructive-bg text-destructive-on-bg hover:underline',
      },
      size: {
        default: 'h-control px-4',
        small: 'h-control-small px-3',
        icon: 'size-control',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);
