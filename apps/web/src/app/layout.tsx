import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import { THEME_INIT } from "@/lib/theme-init";
import "./globals.css";

// Self-hosted by next/font, with size-adjusted fallbacks, so text doesn't jump when the font arrives.
const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
const instrumentSerif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--font-instrument-serif" });

export const metadata: Metadata = {
  title: "Sourced",
  description: "Upload your documents and ask questions. Every answer shows the exact passage it came from.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF9F6" },
    { media: "(prefers-color-scheme: dark)", color: "#1C1B19" },
  ],
  // Lets the layout reach under the notch and home bar; padding uses env(safe-area-inset-*).
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // data-theme is set by THEME_INIT before React runs, so the server's html and the browser's differ on purpose.
    <html lang="en" suppressHydrationWarning className={`h-full antialiased ${geist.variable} ${geistMono.variable} ${instrumentSerif.variable}`}>
      <head>
        {/* A fixed string from lib/theme.ts (no user or model text): picks light or dark before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body className="h-full font-sans">{children}</body>
    </html>
  );
}
