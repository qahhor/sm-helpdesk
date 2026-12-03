import type { ReactNode } from 'react';
import { ReaderShell } from '@/ui/reader/ReaderShell';

export default function ReleaseLayout({ children }: { children: ReactNode }) {
  return <ReaderShell>{children}</ReaderShell>;
}
