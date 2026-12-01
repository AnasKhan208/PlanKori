import type { Metadata } from 'next';
import {
  Hind_Siliguri,
  JetBrains_Mono,
  Plus_Jakarta_Sans,
} from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import {
  getLocale,
  getMessages,
  getTranslations,
} from 'next-intl/server';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: '--font-jakarta',
  subsets: ['latin'],
  display: 'swap',
});

const jetBrainsMono = JetBrains_Mono({
  variable: '--font-jetbrains-mono',
  subsets: ['latin'],
  display: 'swap',
});

const hindSiliguri = Hind_Siliguri({
  variable: '--font-hind-siliguri',
  weight: ['400', '500', '600', '700'],
  subsets: ['bengali', 'latin'],
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata');
  return {
    title: t('title'),
    description: t('description'),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html
      lang={locale}
      className={`${plusJakartaSans.variable} ${jetBrainsMono.variable} ${hindSiliguri.variable} h-full`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
          <div aria-live="polite" aria-atomic="true">
            <Toaster position="top-right" />
          </div>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
