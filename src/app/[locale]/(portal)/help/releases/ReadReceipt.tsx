'use client';

import { useEffect } from 'react';
import { openedRelease } from './actions';

export function ReadReceipt({ version }: { version: string }) {
  useEffect(() => { void openedRelease(version); }, [version]);
  return null;
}
