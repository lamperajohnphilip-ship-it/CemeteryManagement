import type { Metadata } from 'next';
import './globals.css';
import Navigation from '../components/Navigation';
import { ThemeProvider } from '../components/ThemeProvider';
import { THEME_BOOT_SCRIPT } from '../lib/theme-config';

export const metadata: Metadata = {
  title: 'Eternal Rest — Jasaan Cemetery',
  description: 'Municipality of Jasaan Cemetery Portal. Preserving memory. Honoring lives. Guiding families.',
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
