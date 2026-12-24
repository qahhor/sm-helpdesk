'use client';

import { Search } from 'lucide-react';
import { Children, Fragment, isValidElement, lazy, Suspense, useContext, useState, type ComponentProps, type ReactNode } from 'react';
import { searchFeatures } from '@/lib/search-features';
import { cn } from '@/ui/cn';
import { fieldClass } from './field-class';
import { SearchLabels } from './SearchField';

const SearchSelect = lazy(() => import('./SearchSelect'));

// У одного пространства могут быть сотни разделов внутри единственной группы.
function optionCount(children: ReactNode): number {
  let count = 0;
  Children.forEach(children, child => {
    if (count > 8 || !isValidElement<ComponentProps<'option'>>(child) || child.props.hidden || child.props.disabled) return;
    if (child.type === 'optgroup' || child.type === Fragment) count += optionCount(child.props.children);
    else if (child.type === 'option') count++;
  });
  return count;
}

/** Нативный select остаётся источником значения, в том числе для FormData, ref и нескольких значений. */
export function Select({className, hasOwnSearch, ...props}: ComponentProps<'select'> & { hasOwnSearch?: boolean }) {
  const labels = useContext(SearchLabels);
  const [field, setField] = useState<HTMLSelectElement | null>(null);
  const enabled = searchFeatures.pickers && labels && !hasOwnSearch;
  const pick = enabled && !props.disabled && optionCount(props.children) > 8;
  const select = <select className={cn(fieldClass,'h-field cursor-pointer',className, pick && 'pe-16')} {...props}/>;
  if (!enabled) return select;
  // При смене числа вариантов React сохраняет и нативный select, и уже открытый подбор.
  return <span className={pick ? 'relative inline-flex min-w-0 flex-1 items-center' : 'contents'}>
    {select}
    {pick && <button type="button" title={labels.pick} aria-label={labels.pick} aria-haspopup="dialog"
      className="absolute end-5 inline-flex size-control items-center justify-center rounded-control hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(event) => {
        event.preventDefault();
        const target = event.currentTarget.previousElementSibling;
        if (target instanceof HTMLSelectElement) setField(target);
      }}>
      <Search className="size-4" aria-hidden/>
    </button>}
    {field && <Suspense fallback={<span role="status" className="sr-only">{labels.loading}</span>}>
      <SearchSelect field={field} onClose={() => setField(null)}/>
    </Suspense>}
  </span>;
}
