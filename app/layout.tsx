import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PinksheetsOTC',
  description: 'OTC markets on Elysium. Backend integration scaffold.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
