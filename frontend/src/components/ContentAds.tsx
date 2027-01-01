"use client";

import { createContext, useContext, type ReactNode } from "react";
import Script from "next/script";

const Enabled = createContext(false);

export function AdsProvider({enabled, children}: {enabled: boolean; children: ReactNode}) {
  return <Enabled.Provider value={enabled}>{children}</Enabled.Provider>;
}

// Only mounted by pages with public content. Previews never request Google scripts.
export function ContentAds() {
  const enabled = useContext(Enabled);
  return enabled ? <Script id="nikkeari-adsense" strategy="afterInteractive" crossOrigin="anonymous"
    src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9340334743814122" /> : null;
}
