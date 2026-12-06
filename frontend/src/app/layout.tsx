import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { Inter } from 'next/font/google'
import './globals.css'
import { AuthProvider } from '../context/AuthContext'
import Navbar from '../components/Navbar'
import { ThemeSync } from '../components/ThemeSettings'
import { I18nProvider } from '../i18n/I18nProvider'
import { defaultLocale, isLocale, locales, localizePath } from '../i18n/config'
import { getMessages } from '../i18n/messages'
import { themeInitializationScript } from '../lib/theme'

const inter = Inter({ subsets: ['latin'] })
const defaultMetadata = {
  title: 'にけあり！ | NIKKE Arena Analyzer',
  description: 'チャンピオンアリーナがもっと楽しくなるファンサイト',
}

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers()
  const candidate = requestHeaders.get('x-nikke-locale')
  const locale = isLocale(candidate) ? candidate : defaultLocale
  const messages = await getMessages(locale)
  const pathname = requestHeaders.get('x-nikke-pathname') || '/'
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://nikkeari.cc'
  return {
    title: messages['site.title'] || defaultMetadata.title,
    description: messages['site.description'] || defaultMetadata.description,
    alternates: {
      canonical: `${siteUrl}${localizePath(pathname, locale)}`,
      languages: Object.fromEntries(locales.map((item) => [item, `${siteUrl}${localizePath(pathname, item)}`])),
    },
  }
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const requestHeaders = await headers()
  const candidate = requestHeaders.get('x-nikke-locale')
  const locale = isLocale(candidate) ? candidate : defaultLocale
  const messages = await getMessages(locale)

  const pathname = requestHeaders.get("x-nikke-pathname") ?? "";
  // The bulk review opens as a fresh document and displays private image crops.
  const showAds = process.env.NIKKE_LOCAL_BULK_TEST !== "1" && !/\/tournament\/[1-9]\d*\/bulk-(?:players|decks|match-results)\/?$/.test(pathname);

  return (
    <html lang={locale} data-theme="dark" suppressHydrationWarning>
      <head>
        <script id="nikke-theme-init" dangerouslySetInnerHTML={{ __html: themeInitializationScript }} />
        {showAds && <script
          async
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9340334743814122"
          crossOrigin="anonymous"
        />}
      </head>

      <body className={`${inter.className} min-h-screen antialiased`}>
        <ThemeSync />
        <I18nProvider locale={locale} messages={messages}>
          <AuthProvider>
            <Navbar />
            {children}
          </AuthProvider>
        </I18nProvider>
      </body>
    </html>
  )
}
