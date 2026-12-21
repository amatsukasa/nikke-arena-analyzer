"use client";
import { useState } from "react";
import { useCommanderAvatars } from "@/hooks/useCommanderAvatars";
import { useI18n } from "@/i18n/I18nProvider";

export default function CommanderAvatarControls({tournamentId}: {tournamentId?: number}) {
  const {t} = useI18n();
  const avatars = useCommanderAvatars(tournamentId, false); // Deletion never loads image Blobs.
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function remove() {
    if (busy || !window.confirm(t("commanderAvatars.confirmDelete"))) return;
    setBusy(true); setMessage("");
    try {
      await avatars.remove();
      setMessage(t("commanderAvatars.deleted"));
    } catch { setMessage(t("commanderAvatars.failed")); }
    finally { setBusy(false); }
  }
  if (avatars.ended) return <p role="alert">{t("commanderAvatars.sessionChanged")}</p>;
  return <div className="inline-flex flex-wrap items-center gap-2">
    <button type="button" disabled={busy} onClick={() => void remove()} className="rounded-lg border border-line px-3 py-2 text-sm text-muted disabled:opacity-50">
      {t(tournamentId === undefined ? "commanderAvatars.deleteAll" : "commanderAvatars.deleteTournament")}
    </button>
    {message && <span role="status" className="text-sm">{message}</span>}
  </div>;
}
