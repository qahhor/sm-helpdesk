'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { filterFields } from '@/lib/list-search';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { setExtensionAction } from './actions';

type Person = { id: string; name: string; extension: string; label: string };

export function ExtensionDirectory({ people, accountId, search, save, empty }: {
  people: Person[]; accountId?: string; search: string; save: string; empty: string;
}) {
  const [find, setFind] = useState('');
  const shown = new Set(filterFields(people, find, person => ({ text: [person.name], literal: [person.extension] })));
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="relative min-w-0 max-w-md flex-1 basis-52">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground" />
          <Input type="search" aria-label={search} placeholder={search} value={find} onChange={event => setFind(event.target.value)}
            autoComplete="off" className="ps-9" maxLength={100} />
        </div>
        <span aria-live="polite" className="text-sm text-secondary-foreground tabular-nums">{shown.size} / {people.length}</span>
      </div>
      {!shown.size && <p className="text-sm text-secondary-foreground">{empty}</p>}
      {/* При поиске формы остаются на месте, чтобы не потерять ещё не сохранённый номер. */}
      <ul className="flex flex-col divide-y divide-border" data-pbx-extensions="">
        {people.map(person => (
          <li key={person.id} hidden={!shown.has(person)}>
            <form action={setExtensionAction} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
              <input type="hidden" name="userId" value={person.id} />
              {accountId && <input type="hidden" name="accountId" value={accountId} />}
              <label className="min-w-0 wrap-anywhere text-sm font-medium" htmlFor={'ext-' + person.id}>{person.name}</label>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Input id={'ext-' + person.id} name="extension" aria-label={person.label} inputMode="numeric" maxLength={6}
                  className="w-24 tabular-nums" defaultValue={person.extension} />
                <SubmitButton variant="secondary" size="small">{save}</SubmitButton>
              </div>
            </form>
          </li>
        ))}
      </ul>
    </>
  );
}
