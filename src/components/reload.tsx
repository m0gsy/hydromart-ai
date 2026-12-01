'use client';

import { useContext } from 'react';
// The router context itself: outside an app router (the kit's static render, a test) there is none,
// and useRouter() would throw there.
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';

import { ArrowClockwiseIcon } from './icons';
import { Button } from './ui';

/** "Muat ulang": the page's server data is fetched again, nothing else changes. */
export function Reload({ children = 'Muat ulang' }: { children?: string }) {
  const router = useContext(AppRouterContext);
  return (
    <Button variant="text" onPress={() => (router ? router.refresh() : window.location.reload())}>
      {children}
      <ArrowClockwiseIcon />
    </Button>
  );
}
