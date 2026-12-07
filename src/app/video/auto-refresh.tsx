'use client';

// AI-18d: while a video is being made, the page fetches its server data again every `seconds` while it is in view (a tab
// in the background asks nothing, and asks at once when it comes back). Router state and client state (an upload in
// progress, a field being typed) stay; the timer stops when the page no longer renders this.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) router.refresh();
    };
    const timer = setInterval(tick, seconds * 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [router, seconds]);
  return null;
}
