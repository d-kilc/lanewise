import type { Metadata, Viewport } from 'next';
import { Sofia_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

const font = Sofia_Sans({ subsets: ['latin', 'latin-ext'], variable: '--font', display: 'swap' });

const title = 'Lanewise: describe a bike ride, get real loops';
const description =
  'Describe a bike ride in plain English and get two or three real loops to compare on a map.';

/** The picture for shared links is `opengraph-image.png`, next to this file. */
export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, siteName: 'Lanewise', type: 'website' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = { themeColor: '#ffd21a' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={font.variable}>
      <body>{children}</body>
    </html>
  );
}
