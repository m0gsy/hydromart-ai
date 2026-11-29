import type { ReactNode } from 'react';

import type { Arah } from '@/lib/arah';

/** Direction B re-points the colour and type tokens under it (globals.css); A renders the children as they are. */
export function ArahScope({ arah, children }: { arah: Arah; children: ReactNode }) {
  return arah === 'b' ? (
    <div data-arah="b" className="min-h-screen">
      {children}
    </div>
  ) : (
    children
  );
}
