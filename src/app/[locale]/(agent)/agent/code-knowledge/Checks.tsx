import { getTranslations } from 'next-intl/server';

// Отметки относятся только к открытой записи. Без формы, хранения и переноса текста в ответ клиенту.
export async function Checks({ steps }: { steps: string[] }) {
  const t = await getTranslations('agent.codeKnowledge');
  return (
    <fieldset className="min-w-0 space-y-1" data-code-steps="">
      <legend className="mb-1 text-sm font-semibold">{t('card.whatToCheck')}</legend>
      {steps.map((step, index) => (
        <label key={index} className="flex min-h-control cursor-pointer items-start gap-2 rounded-control bg-card-soft px-3 py-2 text-sm hover:bg-accent has-checked:bg-selected">
          <input className="peer mt-0.5 size-4 shrink-0 accent-primary" type="checkbox" autoComplete="off" />
          <span className="min-w-0 break-words peer-checked:text-selected-foreground peer-checked:line-through">{step}</span>
        </label>
      ))}
      <p className="text-xs text-secondary-foreground">{t('desk.local')}</p>
    </fieldset>
  );
}
