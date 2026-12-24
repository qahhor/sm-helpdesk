// Одно состояние поля для Input, Select и Textarea. Размер и отступы задаёт сам компонент.
export const fieldClass =
  'w-full min-w-0 rounded-control border border-input bg-card px-3 text-base font-medium text-foreground shadow-field outline-none ' +
  'placeholder:text-muted-foreground motion-safe:transition-colors enabled:hover:border-ring focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 ' +
  'disabled:cursor-not-allowed disabled:bg-card-soft disabled:text-muted-foreground disabled:shadow-none ' +
  'aria-invalid:border-destructive aria-invalid:enabled:hover:border-destructive aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:ring-destructive/30';
