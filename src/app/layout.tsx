import type { Metadata } from 'next';
import { Source_Sans_3, Source_Serif_4 } from 'next/font/google';
import { ClientProviders } from './providers';
import './globals.css';

// Fresh Flow (Plan Eksekusi section 5): sans for headings and text, serif only in the video frames. Both
// OFL, served from this app at build time, not from Google at run time.
const serif = Source_Serif_4({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  variable: '--font-source-serif',
  display: 'swap',
});
const sans = Source_Sans_3({ subsets: ['latin'], variable: '--font-source-sans', display: 'swap' });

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
    <html lang="id" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <ClientProviders>{children}</ClientProviders>
      </body>
    </html>
  );
}
