'use client';

// AI-18d: while a video is being made, the page fetches its server data again every `seconds` while it is in view (a tab
// in the background asks nothing). Router state and client state (an upload in progress, a field being typed) stay; the
// timer stops when the page no longer renders this.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
