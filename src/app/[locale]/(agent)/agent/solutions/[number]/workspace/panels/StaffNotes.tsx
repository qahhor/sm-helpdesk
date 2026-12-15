'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { deleteNoteAction, saveNoteAction } from '../../actions/staff-notes';
import { SectionTitle } from '@/ui/components/typography';

// Заметки для сотрудников к статье (веха K1, задача 7; KB-38; решение 0207). Заметка хранится отдельно от текста
// статьи: клиент, посетитель, AI-помощник и AI-сотрудник её не видят, в модель она не уходит. Даты и имена авторов
// готовит страница (даты через getDates()). Свою заметку автор правит и удаляет, чужую удаляет управляющий.

export type StaffNoteView = { noteId: string; body: string; author: string; when: string; edited: boolean; mine: boolean; canEdit: boolean; canDelete: boolean };

export type StaffNotesLabels = {
  title: string;
  hint: string;
  empty: string;
  add: string;
  addLabel: string;
  save: string;
  edit: string;
  editLabel: string;
  cancel: string;
  remove: string;
  removeConfirm: string;
  you: string;
  edited: string;
  limit: string;
  errors: Record<'forbidden' | 'invalid_input' | 'not_found' | 'failed', string>;
};

export function StaffNotes({ number, notes, canWrite, maxLength, labels }: { number: number; notes: StaffNoteView[]; canWrite: boolean; maxLength: number; labels: StaffNotesLabels }) {
  const router = useRouter();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ noteId: string; body: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (action: () => Promise<{ ok: true } | { ok: false; code: string }>, done: () => void) =>
    start(async () => {
      setError(null);
      const result = await action();
      if (!result.ok) {
        setError(result.code in labels.errors ? labels.errors[result.code as keyof StaffNotesLabels['errors']] : labels.errors.failed);
        return;
      }
      done();
      router.refresh();
    });

  return (
    <section aria-labelledby="staff-notes-title" className="flex flex-col gap-3" data-testid="staff-notes">
      <SectionTitle id="staff-notes-title">
        {labels.title}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground">{labels.hint}</p>
      {error && <Alert tone="danger">{error}</Alert>}
      {notes.length === 0 ? (
        <p className="text-sm text-secondary-foreground">{labels.empty}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {notes.map((note) => (
            <li key={note.noteId} data-note={note.noteId}>
              <Card className="flex flex-col gap-2 p-3">
                <p className="text-xs text-secondary-foreground">
                  {note.mine ? labels.you : note.author}, {note.when}
                  {note.edited && `, ${labels.edited}`}
                </p>
                {editing?.noteId === note.noteId ? (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      run(() => saveNoteAction({ number, noteId: note.noteId, body: editing.body }), () => setEditing(null));
                    }}
                  >
                    <Label htmlFor={`note-edit-${note.noteId}`} className="sr-only">
                      {labels.editLabel}
                    </Label>
                    <Textarea id={`note-edit-${note.noteId}`} value={editing.body} maxLength={maxLength} required className="min-h-20" onChange={(event) => setEditing({ noteId: note.noteId, body: event.target.value })} />
                    <div className="flex flex-wrap gap-2">
                      {/* submit-plain: форма с обработчиком onSubmit без действия сервера, повторную отправку держит её состояние */}
                      <Button type="submit" size="small" disabled={pending || editing.body.trim() === ''}>
                        {labels.save}
                      </Button>
                      <Button type="button" variant="secondary" size="small" onClick={() => setEditing(null)}>
                        {labels.cancel}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <p className="break-words whitespace-pre-wrap">{note.body}</p>
                )}
                {removing === note.noteId ? (
                  <div className="flex flex-wrap items-center gap-2" role="group" aria-label={labels.removeConfirm}>
                    <span className="text-sm">{labels.removeConfirm}</span>
                    <Button type="button" variant="danger" size="small" disabled={pending} onClick={() => run(() => deleteNoteAction({ number, noteId: note.noteId }), () => setRemoving(null))}>
                      {labels.remove}
                    </Button>
                    <Button type="button" variant="secondary" size="small" onClick={() => setRemoving(null)}>
                      {labels.cancel}
                    </Button>
                  </div>
                ) : (
                  editing?.noteId !== note.noteId &&
                  (note.canEdit || note.canDelete) && (
                    <div className="flex flex-wrap gap-2">
                      {note.canEdit && (
                        <Button type="button" variant="secondary" size="small" onClick={() => setEditing({ noteId: note.noteId, body: note.body })}>
                          {labels.edit}
                        </Button>
                      )}
                      {note.canDelete && (
                        <Button type="button" variant="secondary" size="small" onClick={() => setRemoving(note.noteId)}>
                          {labels.remove}
                        </Button>
                      )}
                    </div>
                  )
                )}
              </Card>
            </li>
          ))}
        </ol>
      )}
      {canWrite && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            run(() => saveNoteAction({ number, body: draft }), () => setDraft(''));
          }}
        >
          <Label htmlFor="note-new">{labels.addLabel}</Label>
          <Textarea id="note-new" value={draft} maxLength={maxLength} required aria-describedby="note-new-limit" className="min-h-20" onChange={(event) => setDraft(event.target.value)} />
          <p id="note-new-limit" className="text-xs text-secondary-foreground">
            {labels.limit}
          </p>
          {/* submit-plain: форма с обработчиком onSubmit без действия сервера, повторную отправку держит её состояние */}
          <Button type="submit" variant="secondary" size="small" className="self-start" disabled={pending || draft.trim() === ''}>
            {labels.add}
          </Button>
        </form>
      )}
    </section>
  );
}
