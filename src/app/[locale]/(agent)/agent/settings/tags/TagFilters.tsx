'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import type { TagColor } from '@/modules/hdr/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { type Filters, TAGS_PATH } from './directory';

type Labels = {
  search: string; any: string; colors: { value: TagColor; label: string }[]; sort: string;
  name: string; popular: string; find: string; reset: string;
};

export function TagFilters({ filters, labels, result }: { filters: Filters; labels: Labels; result: string }) {
  const router = useRouter();
  const active = filters.find || filters.color || filters.usage !== 'all' || filters.sort !== 'name';
  return (
    <form method="get" role="search" aria-label={labels.search} className="flex min-w-0 flex-col gap-2"
      onSubmit={event => {
        event.preventDefault();
        const params = new URLSearchParams();
        for (const [key, value] of new FormData(event.currentTarget)) {
          if (typeof value === 'string' && value) params.set(key, value);
        }
        router.replace(location.pathname + (params.size ? '?' + params : ''), { scroll: false });
      }}>
      {filters.usage !== 'all' && <input type="hidden" name="usage" value={filters.usage} />}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @md:grid-cols-2 @4xl:grid-cols-12">
        <div className="relative min-w-0 @md:col-span-2 @4xl:col-span-4">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 hidden size-4 -translate-y-1/2 text-secondary-foreground @md:block" />
          <Input key={filters.find} type="search" id="list-q" name="find" data-live-search="" autoComplete="off"
            placeholder={labels.search} aria-label={labels.search} maxLength={100} defaultValue={filters.find} className="@md:ps-10" />
        </div>
        <div className="col-span-2 flex min-w-0 @md:col-span-1 @4xl:col-span-3">
          <Select key={filters.color} id="tag-filter-color" name="color" defaultValue={filters.color}
            aria-label={labels.any} onChange={event => event.target.form?.requestSubmit()}>
            <option value="">{labels.any}</option>
            {labels.colors.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
        <div className="col-span-2 flex min-w-0 @md:col-span-1 @4xl:col-span-3">
          <Select key={filters.sort} name="sort" id="tag-sort" aria-label={labels.sort} defaultValue={filters.sort === 'popular' ? 'popular' : ''}
            onChange={event => event.target.form?.requestSubmit()}>
            <option value="">{labels.name}</option>
            <option value="popular">{labels.popular}</option>
          </Select>
        </div>
        <SubmitButton variant="secondary" className="col-start-2 row-start-1 h-field px-3 @md:col-span-2 @md:col-start-auto @md:row-start-auto">
          <Search aria-hidden className="size-4 @md:hidden" /><span className="sr-only @md:not-sr-only">{labels.find}</span>
        </SubmitButton>
      </div>
      {active && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-secondary-foreground" role="status">{result}</span>
        <Link href={TAGS_PATH} scroll={false} className="inline-flex min-h-control-small items-center font-medium text-link hover:underline">{labels.reset}</Link>
      </div>}
    </form>
  );
}
