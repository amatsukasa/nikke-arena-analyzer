import { Suspense } from "react";
import type { Metadata } from "next";
import BulkDeckPage from "./BulkDeckPage";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function Page() {
  return <Suspense><BulkDeckPage /></Suspense>;
}
