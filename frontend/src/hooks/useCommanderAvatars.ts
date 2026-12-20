"use client";
import { useEffect, useMemo, useState } from "react";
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
  const {user, token} = useAuth();
  const session = useMemo(() => user && token ? referenceSession(user.id, token) : null, [user?.id, token]);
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
    if (load && session?.active() && tournamentId) {
      Promise.resolve().then(() => listCommanderAvatars(session, tournamentId)).then(records => {
        if (cancelled || !session.active()) return;
        for (const record of records) urls.set(record.playerId, URL.createObjectURL(record.blob));
      }).catch(() => {}).finally(() => {
        if (!cancelled) setLoaded({session, tournamentId, revision, urls});
      });
    }
    return () => { cancelled = true; for (const url of urls.values()) URL.revokeObjectURL(url); };
  }, [session, tournamentId, revision, load]);
  const urls = session?.active() && loaded?.session === session && loaded.tournamentId === tournamentId && loaded.revision === revision ? loaded.urls : undefined;
  return {
    resolve: (playerId?: number | null, serverUrl?: string | null) => (playerId ? urls?.get(playerId) : undefined) ?? serverUrl ?? null,
    active: () => Boolean(session?.active()),
    hasLocal: (playerId: number) => Boolean(urls?.has(playerId)),
    async save(images: {playerId: number; source: Blob | string}[]) {
      if (!session || !tournamentId || !session.active()) throw new Error("Avatar session ended");
      const encoded = await Promise.all(images.map(async ({playerId, source}) => ({playerId, blob: await avatarWebP(source)})));
      await saveCommanderAvatars(session, tournamentId, encoded); notify();
    },
    async remove(playerId?: number) {
      if (!session) throw new Error("Avatar session ended");
      await deleteCommanderAvatars(session, tournamentId, playerId); notify();
    },
  };
}
