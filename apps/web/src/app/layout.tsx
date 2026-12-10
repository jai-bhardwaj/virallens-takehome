import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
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
  themeColor: "#FAF9F6",
  // Lets the layout reach under the notch and home bar; padding uses env(safe-area-inset-*).
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full antialiased ${geist.variable} ${geistMono.variable} ${instrumentSerif.variable}`}>
      <body className="h-full font-sans">{children}</body>
    </html>
  );
}
