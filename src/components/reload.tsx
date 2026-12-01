'use client';

import { useRouter } from 'next/navigation';

import { ArrowClockwiseIcon } from './icons';
import { Button } from './ui';

/** "Muat ulang": the page's server data is fetched again, nothing else changes. */
export function Reload({ children = 'Muat ulang' }: { children?: string }) {
  const router = useRouter();
  return (
    <Button variant="text" onPress={() => router.refresh()}>
      {children}
      <ArrowClockwiseIcon />
    </Button>
  );
}
