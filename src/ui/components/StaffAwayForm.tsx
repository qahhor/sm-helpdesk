import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';

// "Не назначать мне до" (HDW1, Ж; решение 0580): одна форма для кабинета сотрудника и карточки у администратора.
// Дата: последний день, когда правила не назначают обращения. Снять: кнопка с пустой датой. Тексты приходят готовыми.

export type StaffAwayLabels = { title: string; hint: string; field: string; save: string; clear: string; current: string | null };

export function StaffAwayForm({
  action,
  until,
  bounds,
  userId,
  labels,
  id = 'field-staff-away',
}: {
  action: (formData: FormData) => Promise<void>;
  until: string | null;
  bounds: { min: string; max: string };
  /** Чья отметка: задан только в карточке администратора. */
  userId?: string;
  labels: StaffAwayLabels;
  id?: string;
}) {
  return (
    <div data-staff-away="" className="flex flex-col gap-2">
      <h3 className="text-base font-semibold">{labels.title}</h3>
      <p id={`${id}-hint`} className="text-sm text-secondary-foreground">
        {labels.hint}
      </p>
      {labels.current && (
        <p data-staff-away-current="" className="text-sm font-medium">
          {labels.current}
        </p>
      )}
      <form action={action} className="flex flex-wrap items-end gap-2">
        {userId && <input type="hidden" name="userId" value={userId} />}
        <div className="flex flex-col gap-1">
          <Label htmlFor={id}>{labels.field}</Label>
          <Input id={id} name="until" type="date" min={bounds.min} max={bounds.max} defaultValue={until ?? ''} required aria-describedby={`${id}-hint`} className="w-44" />
        </div>
        <SubmitButton variant="secondary" size="small">
          {labels.save}
        </SubmitButton>
      </form>
      {until && (
        <form action={action}>
          {userId && <input type="hidden" name="userId" value={userId} />}
          <input type="hidden" name="until" value="" />
          <SubmitButton variant="ghost" size="small" data-staff-away-clear="">
            {labels.clear}
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
