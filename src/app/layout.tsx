import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { ClientProviders } from './providers';
import './globals.css';

// Desain Akrab: Plus Jakarta Sans (OFL, licence next to the file) for every heading and text. Self-hosted, not
// next/font/google: that downloads at build time, and a Google outage then fails `npm run build` with an error
// that reads like a code defect. This is the `latin` subset of the variable font (27 kB, weights 400 to 800).
const jakarta = localFont({
  src: './fonts/PlusJakartaSans-latin.woff2',
  weight: '400 800',
  style: 'normal',
  display: 'swap',
  variable: '--font-jakarta',
});

export const metadata: Metadata = {
  title: { default: 'HYDROMART AI Company', template: '%s | HYDROMART AI' },
  // An internal tool: nothing here belongs in a search engine.
  robots: { index: false, follow: false },
  // No icon file yet (the logo is the owner's to give). An empty one keeps browsers from
  // asking for /favicon.ico, a 404 that every page would log as a console error.
  icons: { icon: 'data:,' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={`${jakarta.variable}`}>
      <body>
        <ClientProviders>{children}</ClientProviders>
      </body>
    </html>
  );
}
