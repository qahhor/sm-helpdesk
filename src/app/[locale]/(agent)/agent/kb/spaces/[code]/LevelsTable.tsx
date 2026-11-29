import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { KB_LEVEL_MAX, KB_LEVELS, KB_SPACE_ROLES, type KbSpaceRole } from '@/modules/hdk/api/constants';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { setMemberLevelAction, setRoleLevelAction } from '../actions';

// Уровни доступа пространства (веха K0, задача 5; ТЗ 18.5): уровни ролей и личные уровни сотрудников. Каждое
// изменение требует свежего входа и пишет журнал аудита (api/spaces.ts). Запись роли admin не меняется: администратор
// всегда управляющий (и триггер базы). Личный уровень администратору не нужен, его в выборе нет.

const LEVELS = Array.from({ length: KB_LEVEL_MAX - KB_LEVELS.none + 1 }, (_, index) => KB_LEVELS.none + index);

export type StaffOption = { userId: string; name: string; role: KbSpaceRole };

export async function LevelsTable({
  code,
  roleLevels,
  members,
  staff,
  levelsNotice,
  membersNotice,
}: {
  code: string;
  roleLevels: Partial<Record<KbSpaceRole, number>>;
  members: { userId: string; level: number }[];
  staff: StaffOption[];
  /** Итог действия с уровнями ролей и с личными уровнями: стоит в своей части (проверка K0, F1). */
  levelsNotice?: ReactNode;
  membersNotice?: ReactNode;
}) {
  const k = await getTranslations('agent.kb.spaces');
  const nameOf = new Map(staff.map((person) => [person.userId, person.name]));
  const withoutPersonal = staff.filter((person) => person.role !== 'admin' && !members.some((member) => member.userId === person.userId));
  const levelOptions = LEVELS.map((level) => (
    <option key={level} value={level}>
      {k(`levels.${level}`)}
    </option>
  ));

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="space-levels" className="flex scroll-mt-header flex-col gap-3">
        <h2 id="space-levels" className="text-lg font-semibold">
          {k('roleLevels.title')}
        </h2>
        {levelsNotice}
        <p className="text-sm text-secondary-foreground">{k('roleLevels.intro')}</p>
        <Card className="overflow-x-auto">
          <table className="w-full text-sm" aria-labelledby="space-levels" data-testid="space-role-levels">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {k('roleLevels.role')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {k('roleLevels.level')}
                </th>
              </tr>
            </thead>
            <tbody>
              {KB_SPACE_ROLES.map((role) => (
                <tr key={role} data-role={role} className="border-b border-border align-middle last:border-b-0">
                  <th scope="row" className="px-3 py-3 text-start font-normal">
                    {k(`roles.${role}`)}
                  </th>
                  <td className="px-3 py-2">
                    {role === 'admin' ? (
                      <span className="text-secondary-foreground">
                        {k(`levels.${KB_LEVEL_MAX}`)}. {k('roleLevels.adminFixed')}
                      </span>
                    ) : (
                      <form action={setRoleLevelAction} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="code" value={code} />
                        <input type="hidden" name="role" value={role} />
                        <Select name="level" defaultValue={String(roleLevels[role] ?? KB_LEVELS.none)} aria-label={k('roleLevels.levelOf', { role: k(`roles.${role}`) })}>
                          {levelOptions}
                        </Select>
                        <SubmitButton variant="secondary" size="small">
                          {k('save')}
                        </SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>

      <section aria-labelledby="space-members" className="flex scroll-mt-header flex-col gap-3">
        <h2 id="space-members" className="text-lg font-semibold">
          {k('members.title')}
        </h2>
        {membersNotice}
        {members.length === 0 ? (
          <p className="text-sm text-secondary-foreground">{k('members.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="space-members">
            {members.map((member) => {
              const name = nameOf.get(member.userId) ?? k('members.unknown');
              return (
                <li key={member.userId} data-member={member.userId} className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-card p-3">
                  <span className="min-w-0 flex-1 break-words font-medium">{name}</span>
                  <form action={setMemberLevelAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="code" value={code} />
                    <input type="hidden" name="userId" value={member.userId} />
                    <Select name="level" defaultValue={String(member.level)} aria-label={k('members.levelOf', { name })}>
                      {levelOptions}
                    </Select>
                    <SubmitButton variant="secondary" size="small">
                      {k('save')}
                    </SubmitButton>
                    <SubmitButton name="remove" value="1" variant="secondary" size="small" aria-label={k('members.removeOf', { name })}>
                      {k('members.remove')}
                    </SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
        {withoutPersonal.length > 0 && (
          <form action={setMemberLevelAction} className="flex flex-wrap items-end gap-3" aria-label={k('members.add')}>
            <input type="hidden" name="code" value={code} />
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor="member-user">{k('members.person')}</Label>
              <Select id="member-user" name="userId" required defaultValue="">
                <option value="" disabled>
                  {k('members.choose')}
                </option>
                {withoutPersonal.map((person) => (
                  <option key={person.userId} value={person.userId}>
                    {person.name} ({k(`roles.${person.role}`)})
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="member-level">{k('roleLevels.level')}</Label>
              <Select id="member-level" name="level" defaultValue={String(KB_LEVELS.reader)}>
                {levelOptions}
              </Select>
            </div>
            <SubmitButton variant="secondary">
              {k('members.add')}
            </SubmitButton>
          </form>
        )}
      </section>
    </div>
  );
}
