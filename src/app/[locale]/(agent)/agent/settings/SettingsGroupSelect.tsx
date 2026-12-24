'use client';

import type { ReactNode } from 'react';
import { Select } from '@/ui/components/select';

/** Та же форма GET, что и у кнопки поиска. При смене группы сохраняется незавершённый ввод. */
export function SettingsGroupSelect({ current, children }: { current: string; children: ReactNode }) {
  return (
    <Select
      id="settings-group"
      name="group"
      defaultValue={current}
      onChange={(event) => event.currentTarget.form?.requestSubmit()}
    >
      {children}
    </Select>
  );
}
