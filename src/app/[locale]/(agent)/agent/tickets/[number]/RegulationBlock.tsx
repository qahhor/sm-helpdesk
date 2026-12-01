import { Link } from '@/i18n/navigation';

// Регламент первой линии в окне передачи на вторую линию (веха K4, поток Г, задача 11; KB-54). Заголовок регламента
// стоит в подписи группы флажков, пункты регламента это флажки окна. Здесь ссылка на статью целиком и подсказка, если
// пунктов списка в регламенте нет. Текст регламента берётся из hdk_published от имени сотрудника.

type Props = {
  number: number;
  locale: string;
  labels: { open: string; noItems: string | null };
};

export function RegulationBlock({ number, locale, labels }: Props) {
  return (
    <div className="flex flex-col gap-1 text-sm" data-regulation={number}>
      {labels.noItems && <p className="text-secondary-foreground">{labels.noItems}</p>}
      <Link href={`/agent/solutions/${number}?locale=${locale}`} className="self-start text-link underline-offset-2 hover:underline" target="_blank">
        {labels.open}
      </Link>
    </div>
  );
}
