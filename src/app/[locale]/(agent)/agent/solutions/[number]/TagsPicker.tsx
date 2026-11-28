'use client';

import { useState } from 'react';
import { ARTICLE_TAGS_MAX, TAG_NAME_MAX } from '@/modules/hdk/api/constants';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { createTagAction, setTagsAction } from '../actions';

// Теги статьи в редакторе (веха K0, задачи 4 и 5; KB-16; решения 0192, 0193): отметки сохраняются сразу, новый тег
// создаётся по русскому названию и сразу ставится статье. Не больше 20 тегов (проверяет и модуль hdk). Права, журнал
// аудита и копию для читателей ведёт api/tags.ts.

export type TagsLabels = {
  field: string;
  hint: string;
  none: string;
  name: string;
  create: string;
  saved: string;
  errorConflict: string;
  errorForbidden: string;
  errorInvalid: string;
};

const MAX = ARTICLE_TAGS_MAX;

export function TagsPicker({ number, tags: initialTags, selected: initialSelected, editable, labels }: { number: number; tags: { tagId: string; name: string }[]; selected: string[]; editable: boolean; labels: TagsLabels }) {
  const [tags, setTags] = useState(initialTags);
  const [selected, setSelected] = useState(initialSelected);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const errorText = (code: string) => (code === 'conflict' ? labels.errorConflict : code === 'forbidden' ? labels.errorForbidden : labels.errorInvalid);

  const save = async (next: string[]) => {
    const before = selected;
    setSelected(next);
    setMessage(null);
    const response = await setTagsAction({ number, tagIds: next }).catch(() => null);
    if (!response || !response.ok) {
      setSelected(before);
      setMessage({ tone: 'danger', text: errorText(response?.ok === false ? response.code : 'invalid_input') });
      return;
    }
    setSelected(response.tagIds);
    setMessage({ tone: 'success', text: labels.saved });
  };

  const create = async () => {
    const value = name.trim();
    if (!value) return;
    setMessage(null);
    const response = await createTagAction({ name: { ru: value } }).catch(() => null);
    if (!response || !response.ok) {
      setMessage({ tone: 'danger', text: errorText(response?.ok === false ? response.code : 'invalid_input') });
      return;
    }
    setTags((current) => [...current.filter((tag) => tag.tagId !== response.tagId), { tagId: response.tagId, name: value }]);
    setName('');
    await save([...selected, response.tagId]);
  };

  return (
    <section id="solution-tags" aria-labelledby="solution-tags-title" className="flex flex-col gap-3" data-testid="solution-tags">
      <h2 id="solution-tags-title" className="text-lg font-semibold">
        {labels.field}
      </h2>
      <p className="text-sm text-secondary-foreground">{labels.hint}</p>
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
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="solution-tag-new">{labels.name}</Label>
            <Input id="solution-tag-new" value={name} maxLength={TAG_NAME_MAX} autoComplete="off" onChange={(event) => setName(event.target.value)} />
          </div>
          <Button type="button" variant="secondary" onClick={() => void create()}>
            {labels.create}
          </Button>
        </div>
      )}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </section>
  );
}
