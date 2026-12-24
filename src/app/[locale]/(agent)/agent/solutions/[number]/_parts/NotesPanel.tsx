import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { STAFF_NOTE_MAX } from '@/modules/hdk/api/constants';
import type { listNotes } from '@/modules/hdk/api/staff-notes';
import { StaffNotes } from '../workspace/panels/StaffNotes';

/** Заметки для сотрудников (веха K1, задача 7): у статьи, а не у языка; имена авторов из справочника сотрудников. */
export async function NotesPanel({ number, archived, notes, nameOf }: { number: number; archived: boolean; notes: Awaited<ReturnType<typeof listNotes>>; nameOf: ReadonlyMap<string, string> }) {
  const nt = await getTranslations('agent.kb.notes');
  const d = await getDates();
  return (
    <StaffNotes
      number={number}
      canWrite={notes.canWrite && !archived}
      maxLength={STAFF_NOTE_MAX}
      notes={notes.notes.map((note) => ({
        noteId: note.noteId,
        body: note.body,
        author: (note.authorId && nameOf.get(note.authorId)) || nt('unknownAuthor'),
        when: d.dateTime(note.createdOn),
        edited: note.modifiedOn.getTime() - note.createdOn.getTime() > 1000,
        mine: note.mine,
        canEdit: note.canEdit && !archived,
        canDelete: note.canDelete,
      }))}
      labels={{
        title: nt('title'),
        hint: nt('hint'),
        empty: nt('empty'),
        add: nt('add'),
        addLabel: nt('addLabel'),
        save: nt('save'),
        edit: nt('edit'),
        editLabel: nt('editLabel'),
        cancel: nt('cancel'),
        remove: nt('remove'),
        removeConfirm: nt('removeConfirm'),
        you: nt('you'),
        edited: nt('edited'),
        limit: nt('limit', { max: STAFF_NOTE_MAX }),
        errors: { forbidden: nt('errors.forbidden'), invalid_input: nt('errors.invalid_input'), not_found: nt('errors.not_found'), failed: nt('errors.failed') },
      }}
    />
  );
}
