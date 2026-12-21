"use client";
import { useState } from "react";
import { UserRound } from "lucide-react";

export default function CommanderAvatarImage({src, fallback, alt = "", className, ...dimensions}: {
  src?: string | null; fallback?: string | null; alt?: string; className?: string;
  width?: number; height?: number;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const current = [src, fallback].find(url => url && !failed.includes(url));
  return current ? <img key={current} src={current} alt={alt} className={className} {...dimensions}
    onError={() => setFailed(previous => [...previous.slice(-3), current])} />
    : <span className={`inline-flex items-center justify-center bg-surface-raised text-quiet ${className ?? ""}`} role={alt ? "img" : undefined} aria-label={alt || undefined}><UserRound size={20} aria-hidden="true"/></span>;
}
