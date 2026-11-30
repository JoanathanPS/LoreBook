import type { Metadata, Viewport } from "next";
import { Geist_Mono, Overpass } from "next/font/google";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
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

// Runs before first paint so the saved or system theme never flashes.
const themeScript = `try{var t=localStorage.getItem("lb-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";if(t==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

export const metadata: Metadata = {
  title: "LoreBook — AI-powered study workspace for engineering students",
  description:
    "Turn PDFs, lecture recordings, and handwritten notes into a chat-able, quizzable, mastery-tracked study workspace.",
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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f3" },
    { media: "(prefers-color-scheme: dark)", color: "#121316" },
  ],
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
        <Analytics />
      </body>
    </html>
  );
}
