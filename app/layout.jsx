import './globals.css'
import SiteBanner from '../components/SiteBanner'
import BfBanner from '../components/BfBanner'
import PwaInstall from '../components/PwaInstall'
import VersionCheck from '../components/VersionCheck'
import GoogleAds from '../components/GoogleAds'
import { AdSenseScript } from '../components/AdSense'
import ReferralCapture from '../components/ReferralCapture'
import PageBeacon from '../components/PageBeacon'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import localFont from 'next/font/local'

// Self-hosted fonts (no Google Fonts fetch at build time).
const display = localFont({ src: './fonts/syne-latin-wght-normal.woff2', weight: '400 800', variable: '--font-display', display: 'swap' })
const body = localFont({ src: './fonts/inter-latin-wght-normal.woff2', weight: '100 900', variable: '--font-body', display: 'swap' })
const mono = localFont({ src: './fonts/jetbrains-mono-latin-600-normal.woff2', weight: '600', variable: '--font-mono', display: 'swap' })

const SITE = 'https://viralaiclipper.com'
const TITLE = 'Viral AI Clipper — Turn one video into up to 8 viral-ready clips'
const DESC = 'Paste a link. The AI finds the hooks, cuts the dead air, burns in captions and scores every clip for TikTok, Reels and Shorts.'

export const metadata = {
  metadataBase: new URL(SITE),
  title: { default: TITLE, template: '%s · Viral AI Clipper' },
  description: DESC,
  applicationName: 'Viral AI Clipper',
  keywords: ['AI video clipper', 'YouTube to Shorts', 'TikTok clips', 'Reels', 'auto captions', 'viral clips'],
  alternates: { canonical: '/' },
  openGraph: { type: 'website', url: SITE, siteName: 'Viral AI Clipper', title: TITLE, description: DESC },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESC },
  robots: { index: true, follow: true },
  appleWebApp: { capable: true, title: 'AI Clipper', statusBarStyle: 'black-translucent' },
  icons: { apple: '/apple-touch-icon.png' },
  other: { 'mobile-web-app-capable': 'yes' },
}

export const viewport = {
  themeColor: '#0A0A0F',
  colorScheme: 'dark',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body><SiteBanner /><BfBanner />{children}<PwaInstall /><VersionCheck /><AdSenseScript /><GoogleAds /><ReferralCapture /><PageBeacon /><Analytics /><SpeedInsights /></body>
    </html>
  )
}
