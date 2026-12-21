"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { commanderHeaders } from "@/lib/commanderSession";
import { useAuth } from "@/context/AuthContext";
import { referenceSession } from "@/lib/bulkMatchStorage";
import { listCommanderAvatars, saveCommanderAvatars, deleteCommanderAvatars, avatarWebP } from "@/lib/commanderAvatarStorage";
const EVENT = "nikke-commander-avatars-changed";
function notify() {
  window.dispatchEvent(new Event(EVENT));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(EVENT); channel.postMessage(null); channel.close();
  }
}
export function useCommanderAvatars(tournamentId?: number, load = true) {
  const {user, token, isLoading} = useAuth();
  const session = useMemo(() => user && token ? referenceSession(user.id, token) : null, [user?.id, token]);
  const original = useRef(session);
  const invalid = useRef(false);
  const [ended, setEnded] = useState(false);
  const invalidate = useCallback(() => {
    invalid.current = true;
    setEnded(true);
  }, []);
  // Once changed, this editor stays invalid even if the original account comes back.
  useEffect(() => {
    if (isLoading) return;
    original.current ??= session;
    if (original.current !== session) invalidate();
    if (!session) return;
    const check = (event?: Event) => {
      if (!session.active() || (event instanceof StorageEvent &&
          (event.key === null || (event.key === "token" && event.newValue !== token) ||
           (event.key === "user" && !event.newValue)))) invalidate();
    };
    check();
    window.addEventListener("storage", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    const timer = window.setTimeout(invalidate, Math.max(0, session.expires - Date.now()));
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [session, token, isLoading, invalidate]);
  const assertActive = useCallback(() => {
    if (invalid.current || !session?.active() || original.current !== session) {
      invalidate();
      throw new Error("Avatar session ended");
    }
  }, [session, invalidate]);
  const sessionFetch = useCallback(async (url: string, init: RequestInit) => {
    assertActive();
    const response = await fetch(url, {...init, headers: commanderHeaders(token!, init.headers)});
    if (response.status === 401) invalidate();
    assertActive();
    return response;
  }, [assertActive, token, invalidate]);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{session: typeof session; tournamentId: number; revision: number; urls: Map<number, string>}>();
  useEffect(() => {
    const refresh = () => setRevision(n => n + 1);
    window.addEventListener(EVENT, refresh); window.addEventListener("storage", refresh); window.addEventListener("focus", refresh);
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(EVENT) : null;
    if (channel) channel.onmessage = refresh;
    return () => { window.removeEventListener(EVENT, refresh); window.removeEventListener("storage", refresh); window.removeEventListener("focus", refresh); channel?.close(); };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const urls = new Map<number, string>();
    if (load && !ended && session?.active() && tournamentId) {
      Promise.resolve().then(() => listCommanderAvatars(session, tournamentId)).then(records => {
        if (cancelled || !session.active()) return;
        for (const record of records) urls.set(record.playerId, URL.createObjectURL(record.blob));
      }).catch(() => {}).finally(() => {
        if (!cancelled) setLoaded({session, tournamentId, revision, urls});
      });
    }
    return () => { cancelled = true; for (const url of urls.values()) URL.revokeObjectURL(url); };
  }, [session, tournamentId, revision, load, ended]);
  const urls = !ended && session?.active() && loaded?.session === session && loaded.tournamentId === tournamentId && loaded.revision === revision ? loaded.urls : undefined;
  return {
    resolve: (playerId?: number | null, serverUrl?: string | null) => (playerId ? urls?.get(playerId) : undefined) ?? serverUrl ?? null,
    sessionFetch, assertActive, ended, isLoading,
    active: () => !invalid.current && Boolean(session?.active()),
    hasLocal: (playerId: number) => Boolean(urls?.has(playerId)),
    async save(images: {playerId: number; source: Blob | string}[]) {
      assertActive();
      if (!session || !tournamentId) throw new Error("Avatar session ended");
      const encoded = await Promise.all(images.map(async ({playerId, source}) => ({playerId, blob: await avatarWebP(source)})));
      assertActive();
      await saveCommanderAvatars(session, tournamentId, encoded);
      assertActive();
      notify();
    },
    async remove(playerId?: number) {
      assertActive();
      if (!session) throw new Error("Avatar session ended");
      await deleteCommanderAvatars(session, tournamentId, playerId);
      assertActive();
      notify();
    },
  };
}
