'use client';

import { ChevronDown } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ComponentType, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { type MacroRunState, runMacroAction } from './dev-actions';
import type { MacroMenuContentProps } from './MacroMenuContent';

// Меню "Макросы" на странице обращения (FR-AG-15, UX-A-16): несколько действий одним нажатием. Макрос выполняется
// на сервере от имени сотрудника; страница показывает, что сделано и в чём отказано, и перечитывается. Текст шаблона
// макрос не отправляет: сервер кладёт его в черновик ответа, поле ответа показывает его после перечитывания.
// Меню открывается с клавиатуры (Enter, пробел, стрелка вниз), пункты выбираются стрелками и Enter, Esc закрывает.
// version: версия, с которой открыта страница. Если обращение с тех пор изменили другие, макрос ничего не делает, а
// страница перечитывается и называет изменения, как после действий статуса, исполнителя и приоритета (FR-AG-12).

// Код меню (Radix) подгружается по наведению, фокусу или нажатию (аудит 06.12.2026, П6), как меню разделов шапки
// (решение 0228): загруженный компонент лежит в состоянии, отказ загрузки показывается у кнопки и повторяется
// следующим нажатием.

export type MacroMenuLabels = {
  open: string;
  list: string;
  busy: string;
  failed?: string;
  /** Шаблоны с {name}: что сделает макрос, который закрывает обращение или передаёт его на другую линию. */
  confirmClose: string;
  confirmQueue: string;
  confirmRun: string;
  confirmCancel: string;
  filter: string;
  filterEmpty: string;
  check: string;
};

/** Пункт меню: название, сводка действий словами и что спросить перед запуском (HDW1, Б5 и У6). */
export type MacroMenuEntry = { macroId: string; name: string; summary: string; confirm: 'close' | 'queue' | null };

const loadMenu = () => import('./MacroMenuContent');

export function MacroMenu({ number, version, macros, labels }: { number: number; version: string; macros: MacroMenuEntry[]; labels: MacroMenuLabels }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<MacroRunState | null>(null);
  // Макрос, который закроет обращение или передаст его на другую линию, ждёт подтверждения (HDW1, Б5).
  const [asking, setAsking] = useState<MacroMenuEntry | null>(null);
  const execute = (macroId: string) =>
    start(async () => {
      setAsking(null);
      setState(await runMacroAction(number, macroId, version));
      router.refresh();
    });
  const run = (macro: MacroMenuEntry) => {
    if (macro.confirm) setAsking(macro);
    else execute(macro.macroId);
  };
  const [Menu, setMenu] = useState<{ Content: ComponentType<MacroMenuContentProps>; opened: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = useRef(false);
  const loading = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const load = () => {
    if (loading.current) return;
    loading.current = true;
    loadMenu()
      .then((module) => {
        // Лёгкая кнопка в фокусе заменяется кнопкой меню: фокус возвращается на неё (если меню не открывается само).
        refocus.current = !wanted.current && root.current?.contains(document.activeElement) === true;
        setFailed(false);
        setMenu({ Content: module.default, opened: wanted.current });
      })
      .catch(() => {
        loading.current = false;
        if (wanted.current) setFailed(true);
        wanted.current = false;
      });
  };
  const open = () => {
    wanted.current = true;
    setFailed(false);
    load();
  };
  useLayoutEffect(() => {
    if (Menu && refocus.current) root.current?.querySelector<HTMLElement>('button')?.focus();
  }, [Menu]);
  return (
    <div ref={root} className="flex flex-col gap-2" data-macros>
      {Menu ? (
        <Menu.Content macros={macros} labels={labels} pending={pending} opened={Menu.opened} onRun={run} />
      ) : (
        <Button
          variant="secondary"
          size="small"
          className="self-start"
          disabled={pending}
          aria-haspopup="menu"
          aria-expanded={false}
          data-state="closed"
          onPointerEnter={load}
          onFocus={load}
          onClick={open}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return;
            event.preventDefault();
            open();
          }}
        >
          {pending ? labels.busy : labels.open}
          <ChevronDown className="size-4" aria-hidden />
        </Button>
      )}
      {asking && (
        <div role="group" aria-labelledby="macro-confirm-text" data-macro-confirm className="flex flex-col gap-2 rounded-control border border-border bg-card-soft px-3 py-2 text-sm">
          <p id="macro-confirm-text">{(asking.confirm === 'close' ? labels.confirmClose : labels.confirmQueue).replace('{name}', asking.name)}</p>
          <span className="flex gap-2">
            {/* Фокус сразу на кнопке: меню закрылось, подтверждение продолжает действие с клавиатуры. */}
            <Button size="small" autoFocus disabled={pending} onClick={() => execute(asking.macroId)}>
              {labels.confirmRun}
            </Button>
            <Button size="small" variant="secondary" onClick={() => setAsking(null)}>
              {labels.confirmCancel}
            </Button>
          </span>
        </div>
      )}
      {failed && labels.failed && <Alert tone="danger">{labels.failed}</Alert>}
      {state?.error && <Alert tone="danger">{state.error}</Alert>}
      {state?.title && (
        <Alert tone={state.refused && state.refused.length > 0 ? 'info' : 'success'}>
          <span data-macro-result className="flex flex-col gap-1">
            <span className="font-semibold">{state.title}</span>
            {state.done && <span>{state.done}</span>}
            {state.refused?.map((line) => (
              <span key={line} data-macro-refused>
                {line}
              </span>
            ))}
            {state.template && <span>{state.template}</span>}
          </span>
        </Alert>
      )}
    </div>
  );
}
