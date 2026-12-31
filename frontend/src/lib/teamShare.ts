import type { Lineup } from "./teamBookmarks";

export type SharedCharacter = { id: number; name: string; is_template_available: boolean };
export type SharedTeam = {
  token: string;
  slots: Lineup;
  tournaments: number[];
  phase: string;
  server: string;
  season: string;
  capturedAt: number;
  wins: number;
  total: number;
  winRate: number | null;
  attack: number | null;
  defense: number | null;
};
export type ResolvedTeam = SharedTeam & { characters: SharedCharacter[] };
export const validTeamToken = (value: string) =>
  value.length <= 1400 && /^1\.\d+(?:-\d+)*\.\d+(?:-\d+){4}\.[a-z]+\.\d+(?:-\d+){3}\.\d+\.[a-zA-Z0-9_-]{43}$/.test(value);
export const shareImage = (token: string) => "/api/team-share?token=" + token;
export const sharePath = (token: string) => "/share/" + token;
export const shareRate = (value: number | null) => value == null ? "—" : value + "%";
export const shareDate = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";
export function shareContext(data: SharedTeam, t: (key: string) => string) {
  const phase = data.phase === "all" ? t("common.all")
    : data.phase === "legacy" ? t("teamMeaning.legacy") : t("arenaPhases." + data.phase);
  return [data.server, data.season, phase].filter(Boolean).join(" / ");
}

export function postIntent(url: string, text: string) {
  return "https://twitter.com/intent/tweet?" + new URLSearchParams({ text, url }).toString();
}
