// "Ваш ход" в виджете (холст, метка В4; план U2, шаг U2-7г): одна метка в списке обращений и на домашнем экране справки
// (HDK1 Д10). Заливка основным цветом: это призыв к действию, а не статус, поэтому не StatusLabel.
export function YourTurn({ label }: { label: string }) {
  return (
    <span data-your-turn="" className="ms-auto rounded-chip bg-primary px-2 text-xs font-semibold text-primary-foreground">
      {label}
    </span>
  );
}
