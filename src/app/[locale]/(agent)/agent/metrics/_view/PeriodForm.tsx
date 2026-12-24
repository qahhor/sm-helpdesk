'use client';

import type { ComponentProps } from 'react';

export function PeriodForm(props: ComponentProps<'form'>) {
  return <form {...props} onChange={event => {
    const field = event.target;
    if (field instanceof HTMLInputElement && field.type === 'date') {
      const preset = event.currentTarget.elements.namedItem('period');
      if (preset instanceof HTMLSelectElement) preset.value = 'custom';
    }
  }}/>;
}
