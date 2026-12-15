'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ARTICLE_TAGS_MAX, TAG_NAME_MAX } from '@/modules/hdk/api/constants';
import { Alert } from '@/ui/components/alert';

import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { createTagAction, setTagsAction } from '../actions';
import { Button } from '@/ui/components/button';
import { SectionTitle } from '@/ui/components/typography';

// Теги статьи в редакторе (веха K0, задачи 4 и 5; KB-16; решения 0192, 0193): отметки сохраняются сразу, новый тег
// создаётся по русскому названию и сразу ставится статье. Не больше 20 тегов (проверяет и модуль hdk). Права, журнал
// аудита и копию для читателей ведёт api/tags.ts. Отметки уходят на сервер по очереди: быстрые щелчки не возвращают
// на экран старый список из ответа, пришедшего позже (проверка K0, F9). Название существующего тега отмечает его (F8).

export type TagsLabels = {
  field: string;
  /** Подсказка по аудитории статьи (проверка K0, F5): клиенты видят теги только у статьи для клиентов. */
  hintClients: string;
  hintInternal: string;
  none: string;
  name: string;
  create: string;
  saved: string;
  existing: string;
  errorConflict: string;
  errorForbidden: string;
  errorInvalid: string;
};

/** Событие редактора: аудитория статьи сохранена (рабочая область и теги стоят на странице отдельно). */
export const AUDIENCE_EVENT = 'hub:solution-audience';
export type AudienceEventDetail = { number: number; internal: boolean };

const MAX = ARTICLE_TAGS_MAX;

export function TagsPicker({
  number,
  tags: initialTags,
  selected: initialSelected,
  editable,
  internal: initialInternal,
  labels,
}: {
  number: number;
  tags: { tagId: string; name: string }[];
  selected: string[];
  editable: boolean;
  internal: boolean;
  labels: TagsLabels;
}) {
  const [tags, setTags] = useState(initialTags);
  const [selected, setSelected] = useState(initialSelected);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [internal, setInternal] = useState(initialInternal);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  // Последний список, который подтвердил сервер, и очередь: пока идёт запрос, следующий ждёт, уходит только последний.
  const confirmed = useRef(initialSelected);
  const busy = useRef(false);
  const queued = useRef<string[] | null>(null);
  const errorText = (code: string) => (code === 'conflict' ? labels.errorConflict : code === 'forbidden' ? labels.errorForbidden : labels.errorInvalid);

  useEffect(() => {
    const onAudience = (event: Event) => {
      const detail = (event as CustomEvent<AudienceEventDetail>).detail;
      if (detail.number === number) setInternal(detail.internal);
    };
    window.addEventListener(AUDIENCE_EVENT, onAudience);
    return () => window.removeEventListener(AUDIENCE_EVENT, onAudience);
  }, [number]);

  const save = async (next: string[], okText = labels.saved) => {
    setSelected(next);
    setMessage(null);
    if (busy.current) {
      queued.current = next;
      return;
    }
    busy.current = true;
    let target: string[] | null = next;
    let failed: string | null = null;
    while (target) {
      queued.current = null;
      const response = await setTagsAction({ number, tagIds: target }).catch(() => null);
      if (response?.ok) {
        confirmed.current = response.tagIds;
        failed = null;
      } else {
        failed = response?.ok === false ? response.code : 'invalid_input';
      }
      target = queued.current;
    }
    busy.current = false;
    setSelected(confirmed.current);
    setMessage(failed ? { tone: 'danger', text: errorText(failed) } : { tone: 'success', text: okText });
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (!value || creating) return;
    setCreating(true);
    setMessage(null);
    try {
      const response = await createTagAction({ name: { ru: value } }).catch(() => null);
      if (response?.ok) {
        setTags((current) => [...current.filter((tag) => tag.tagId !== response.tagId), { tagId: response.tagId, name: value }]);
        setName('');
        await save([...selected, response.tagId]);
        return;
      }
      // Тег с таким названием уже есть: автор хотел поставить его, а не создать второй.
      const same = response?.ok === false && response.code === 'conflict' ? tags.find((tag) => tag.name.toLocaleLowerCase() === value.toLocaleLowerCase()) : undefined;
      if (same) {
        setName('');
        await save(selected.includes(same.tagId) ? selected : [...selected, same.tagId], labels.existing);
        return;
      }
      setMessage({ tone: 'danger', text: errorText(response?.ok === false ? response.code : 'invalid_input') });
    } finally {
      setCreating(false);
    }
  };

  return (
    <section id="solution-tags" aria-labelledby="solution-tags-title" className="flex flex-col gap-3" data-testid="solution-tags">
      <SectionTitle id="solution-tags-title">
        {labels.field}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground" data-testid="solution-tags-hint">
        {internal ? labels.hintInternal : labels.hintClients}
      </p>
      {tags.length === 0 ? (
        <p className="text-sm text-secondary-foreground">{labels.none}</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-labelledby="solution-tags-title">
          {tags.map((tag) => {
            const checked = selected.includes(tag.tagId);
            return (
              <li key={tag.tagId}>
                <label className="flex items-center gap-2 rounded-chip border border-border bg-card px-3 py-1 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={checked}
                    disabled={!editable || (!checked && selected.length >= MAX)}
                    onChange={() => void save(checked ? selected.filter((id) => id !== tag.tagId) : [...selected, tag.tagId])}
                  />
                  <span className="break-words">{tag.name}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {editable && selected.length < MAX && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void create(event)}>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="solution-tag-new">{labels.name}</Label>
            <Input id="solution-tag-new" value={name} maxLength={TAG_NAME_MAX} autoComplete="off" onChange={(event) => setName(event.target.value)} />
          </div>
          {/* submit-plain: форма с обработчиком onSubmit без действия сервера, повторную отправку держит её состояние */}
          <Button type="submit" variant="secondary" disabled={creating} aria-busy={creating || undefined}>
            {labels.create}
          </Button>
        </form>
      )}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </section>
  );
}
