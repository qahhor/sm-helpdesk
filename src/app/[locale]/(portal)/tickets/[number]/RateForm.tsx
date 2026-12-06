'use client';

import { useActionState, useEffect } from 'react';
import { RATE_INITIAL } from '@/ui/ticket/rate-check';
import { RateFields, type RateLabels } from '@/ui/ticket/RateFields';
import { rateFormAction } from './actions';

// Оценка клиента (FR-TK-11; аудит 06.12.2026, К1): ошибка возвращается состоянием формы, ввод остаётся на месте,
// фокус переходит на текст ошибки.

export function RateForm({ number, labels }: { number: number; labels: RateLabels }) {
  const [state, action, pending] = useActionState(rateFormAction, RATE_INITIAL);
  useEffect(() => {
    if (state.error) document.getElementById('rate-error')?.focus();
  }, [state]);
  return <RateFields number={number} state={state} pending={pending} labels={labels} action={action} />;
}
