import type { Metadata, Viewport } from 'next';
import './globals.css';
import Navigation from '../components/Navigation';
import { ThemeProvider } from '../components/ThemeProvider';
import { THEME_BOOT_SCRIPT } from '../lib/theme-config';

export const metadata: Metadata = {
  title: 'Eternal Rest — Jasaan Cemetery',
  description: 'Municipality of Jasaan Cemetery Portal. Preserving memory. Honoring lives. Guiding families.',
  icons: {
    icon: [
      { url: '/jasaan-logo.png', type: 'image/png' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    shortcut: '/jasaan-logo.png',
    apple: '/jasaan-logo.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="light" data-accent="emerald" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <Navigation />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
