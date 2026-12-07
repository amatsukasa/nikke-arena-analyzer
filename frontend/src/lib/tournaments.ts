export type RegistrationScope = "full_64" | "champion_8";

export interface ChampionshipTitle {
  id: number;
  name: string;
  date: string | null;
}

export interface TournamentSummary {
  id: number;
  name: string;
  date: string;
  start_date?: string | null;
  owner_name?: string | null;
  championship_id?: number | null;
  championship_name?: string | null;
  season?: string | null;
  play_server?: string | null;
  creator_email?: string | null;
  created_by?: number | null;
  created_at?: string;
  publication_status: "draft" | "published";
  published_at?: string | null;
  registration_scope: RegistrationScope;
  provider_game_start_date: string | null;
  game_start_date: string | null;
  display_order: number | null;
  deck_registration_phases?: boolean;
  bulk_deck_reregistration_enabled?: boolean;
  is_champion_arena: boolean;
  has_match_data: boolean;
}

export interface TournamentSeason {
  key: string;
  label: string;
  championshipId?: number;
  tournaments: TournamentSummary[];
}

export const championshipSeasonKey = (id: number) => `championship:${id}`;

export function tournamentSeasonKey(tournament: TournamentSummary) {
  return tournament.championship_id
    ? championshipSeasonKey(tournament.championship_id)
    : `legacy:${tournament.season || "β30"}`;
}

export function tournamentSeasons(tournaments: TournamentSummary[], server: string): TournamentSeason[] {
  const seasons = new Map<string, TournamentSeason>();
  for (const tournament of tournaments) {
    if (tournament.play_server !== server) continue;
    const key = tournamentSeasonKey(tournament);
    const existing = seasons.get(key);
    if (existing) {
      existing.tournaments.push(tournament);
      continue;
    }
    const championshipId = tournament.championship_id ?? undefined;
    const label = championshipId
      ? tournament.championship_name || tournament.name || `#${championshipId}`
      : tournament.season || "β30";
    seasons.set(key, { key, label, championshipId, tournaments: [tournament] });
  }
  return Array.from(seasons.values());
}

export function restoreTournamentSeason(seasons: TournamentSeason[], saved: string | null, fallback: string) {
  return seasons.find(season => season.key === saved)
    ?? seasons.find(season => !season.championshipId && season.label === saved)
    ?? seasons.find(season => season.label === saved)
    ?? seasons.find(season => season.key === fallback)
    ?? seasons[0];
}

export function selectedSeasonTournamentIds(season: TournamentSeason | undefined, specificIds: number[] | null) {
  const ids = Array.from(new Set(season?.tournaments.map(tournament => tournament.id)));
  if (!specificIds) return ids;
  const selected = new Set(specificIds);
  const eligible = ids.filter(id => selected.has(id));
  return eligible.length ? eligible : ids;
}

export const REGISTRATION_SCOPE_LABELS: Record<RegistrationScope, string> = {
  full_64: "64人モード",
  champion_8: "8人モード",
};

export const REGISTRATION_SCOPE_DESCRIPTIONS: Record<RegistrationScope, string> = {
  full_64: "64人分の進級戦とチャンピオン対抗戦を登録します。",
  champion_8: "グループ戦は登録せず、チャンピオン対抗戦へ進出した8人のみ登録します。",
};

export interface TournamentFormScopeState {
  registrationScope: RegistrationScope;
  providerGameStartDate: string;
  providerDateTouched: boolean;
  providerDateInitialized: boolean;
}

export function createTournamentFormScopeState(profileDate?: string | null): TournamentFormScopeState {
  return {
    registrationScope: "full_64",
    providerGameStartDate: profileDate || "",
    providerDateTouched: false,
    providerDateInitialized: profileDate !== undefined,
  };
}

export function editTournamentFormScopeState(tournament: Pick<TournamentSummary, "registration_scope" | "provider_game_start_date">): TournamentFormScopeState {
  return {
    registrationScope: tournament.registration_scope,
    providerGameStartDate: tournament.provider_game_start_date || "",
    providerDateTouched: true,
    providerDateInitialized: true,
  };
}

export function normalizeTournament(value: Partial<TournamentSummary> & Pick<TournamentSummary, "id" | "name" | "date" | "publication_status">): TournamentSummary {
  if (!Number.isInteger(value.id) || value.id <= 0) {
    throw new Error("大会レスポンスに有効なIDがありません。");
  }
  if (value.registration_scope !== undefined && value.registration_scope !== "full_64" && value.registration_scope !== "champion_8") {
    throw new Error("大会の登録範囲が不正です。");
  }
  return {
    ...value,
    registration_scope: value.registration_scope ?? "full_64",
    provider_game_start_date: value.provider_game_start_date ?? null,
    game_start_date: value.game_start_date ?? null,
    display_order: value.display_order ?? null,
    deck_registration_phases: value.deck_registration_phases ?? false,
    is_champion_arena: value.is_champion_arena ?? false,
    has_match_data: value.has_match_data ?? true,
  } as TournamentSummary;
}

export function isValidDateInput(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function japanDateInputValue(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const { year, month, day } = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${year}-${month}-${day}`;
}

export function defaultChampionshipId(titles: readonly Pick<ChampionshipTitle, "id" | "date">[], now = new Date()): string {
  const today = japanDateInputValue(now);
  let latestDate = "";
  let selectedId = "";
  for (const { id, date } of titles) {
    if (date && date > latestDate && date <= today && isValidDateInput(date)) {
      latestDate = date;
      selectedId = String(id);
    }
  }
  return selectedId;
}

export function apiErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  for (const candidate of [record.detail, record.message]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
    if (Array.isArray(candidate)) {
      const messages = candidate.flatMap(item => {
        if (typeof item === "string") return [item];
        if (item && typeof item === "object" && typeof (item as Record<string, unknown>).msg === "string") {
          return [(item as Record<string, string>).msg];
        }
        return [];
      });
      if (messages.length) return messages.join(" / ");
    }
  }
  return fallback;
}
