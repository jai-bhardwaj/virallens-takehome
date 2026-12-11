import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { StatesClient } from "./StatesClient";

export const metadata: Metadata = { title: "UI states · Sourced", robots: { index: false, follow: false } };

/**
 * Every screen state drawn by the real components with fixture data, for checking the app
 * against the prototype without signing in. Off on the production deployment: Vercel sets
 * VERCEL_ENV to "production" there, at build time too, so this page is prerendered as a 404.
 */
export default function StatesPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <Suspense fallback={null}>
      <StatesClient />
    </Suspense>
  );
}
