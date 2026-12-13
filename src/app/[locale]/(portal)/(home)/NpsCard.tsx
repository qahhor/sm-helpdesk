'use client';

import { useActionState, useEffect } from 'react';
import { NPS_INITIAL } from '@/ui/nps/nps-check';
import { NpsFields, type NpsLabels } from '@/ui/nps/NpsFields';
import { npsAnswerAction, npsLaterAction } from '../actions';

// Опрос NPS на главной кабинета (план SQ1, шаг SQ1-1; решение 0421): ошибка возвращается состоянием формы, ввод
// остаётся на месте, фокус переходит на текст ошибки; после ответа карточка говорит спасибо.

export function NpsCard({ labels }: { labels: NpsLabels }) {
  const [state, action, pending] = useActionState(npsAnswerAction, NPS_INITIAL);
  useEffect(() => {
    if (state.error) document.getElementById('nps-error')?.focus();
  }, [state]);
  return <NpsFields state={state} pending={pending} labels={labels} action={action} laterAction={npsLaterAction} />;
}
