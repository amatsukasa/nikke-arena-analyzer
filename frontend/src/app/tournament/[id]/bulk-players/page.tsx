import { Suspense } from "react";
import type { Metadata } from "next";
import BulkPlayerPage from "./BulkPlayerPage";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function Page() {
  return <Suspense><BulkPlayerPage /></Suspense>;
}
