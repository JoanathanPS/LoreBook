import type { Metadata, Viewport } from "next";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import { Geist_Mono, Overpass } from "next/font/google";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { PostHogProvider } from "@/components/analytics/PostHogProvider";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import { OfflineBanner } from "@/components/pwa/OfflineBanner";
import "./globals.css";

// Interface face: a signage sans, fitting the transit-map system.
const overpass = Overpass({
  variable: "--font-overpass",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Serif display face for the marketing pages, self-hosted from public/fonts/.
const fraunces = localFont({
  variable: "--font-fraunces",
  src: [
    { path: "../public/fonts/fraunces-normal.woff2", weight: "400 600", style: "normal" },
    { path: "../public/fonts/fraunces-italic.woff2", weight: "400", style: "italic" },
  ],
});

// Light is the default; dark only when chosen with the toggle. Runs before
// first paint so a saved dark choice never flashes light.
const themeScript = `try{if(localStorage.getItem("lb-theme")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

const TITLE = "LoreBook — AI-powered study workspace for engineering students";

export const metadata: Metadata = {
  // Makes share-preview and canonical URLs absolute.
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: TITLE,
    description: SITE_DESCRIPTION,
    locale: "en_IN",
  },
  twitter: { card: "summary_large_image", title: TITLE, description: SITE_DESCRIPTION },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "LoreBook",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
  },
};

export const viewport: Viewport = {
  themeColor: "#f7f6f3",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${overpass.variable} ${geistMono.variable} ${fraunces.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="antialiased">
        {children}
        <ServiceWorkerRegister />
        <OfflineBanner />
        <Analytics />
        <PostHogProvider />
      </body>
    </html>
  );
}
