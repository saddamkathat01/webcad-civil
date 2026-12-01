import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SKCAD Civil & Structural Studio',
  description: '2D Civil, Structural & Architectural CAD Studio with DXF, Vector PDF & PostgreSQL Sync',
  icons: {
    icon: `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#0f172a"/><path d="M8 24L16 8l8 16M11.5 18h9" stroke="#38bdf8" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    )}`,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="bg-slate-950 text-slate-200 antialiased">{children}</body>
    </html>
  );
}