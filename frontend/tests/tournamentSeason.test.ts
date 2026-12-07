import assert from "node:assert/strict";
import test from "node:test";
import {
  championshipSeasonKey,
  restoreTournamentSeason,
  selectedSeasonTournamentIds,
  tournamentSeasons,
  type TournamentSummary,
} from "../src/lib/tournaments.ts";

function tournament(id: number, overrides: Partial<TournamentSummary> = {}): TournamentSummary {
  return {
    id, name: "Dataset", date: "2026-12-07", publication_status: "published",
    registration_scope: "full_64", provider_game_start_date: null, game_start_date: null, display_order: null,
    play_server: "JP", championship_id: 12, championship_name: "Season 2", season: "Season 2",
    deck_registration_phases: true, is_champion_arena: true, has_match_data: true,
    ...overrides,
  };
}

test("the title ID puts all 12 JP tournaments in Season 2 even with stale beta labels", () => {
  const expected = [211, 213, 214, 215, 217, 218, 219, 222, 224, 227, 228, 229];
  const rows = expected.map(id => tournament(id, [227, 229].includes(id)
    ? { season: "β30", registration_scope: "champion_8" }
    : {}));
  rows.push(tournament(230, { play_server: "KR" }));
  rows.push(tournament(231, { championship_id: null, season: "β30" }));
  rows.push(tournament(232, { championship_id: null, season: null }));
  rows.push(tournament(233, { championship_id: 13 }));

  const seasons = tournamentSeasons(rows, "JP");
  const seasonTwo = seasons.find(season => season.key === championshipSeasonKey(12));
  const legacy = seasons.find(season => season.key === "legacy:β30");
  assert.equal(seasonTwo?.label, "Season 2");
  assert.deepEqual(selectedSeasonTournamentIds(seasonTwo, null), expected);
  assert.deepEqual(selectedSeasonTournamentIds(legacy, null), [231, 232]);
  assert.deepEqual(selectedSeasonTournamentIds(seasons.find(season => season.key === championshipSeasonKey(13)), null), [233]);
  assert.deepEqual(selectedSeasonTournamentIds(seasonTwo, [227, 227, 231, 230]), [227]);
  assert.deepEqual(selectedSeasonTournamentIds(seasonTwo, [231]), expected);
  assert.equal(restoreTournamentSeason(seasons, "β30", "")?.key, legacy?.key);
  assert.equal(restoreTournamentSeason(seasons, "Season 2", "")?.key, seasonTwo?.key);
});

test("a saved title ID survives a rename and keeps separately titled beta tournaments distinct", () => {
  const rows = [
    tournament(1, { championship_name: "Renamed Season", season: "Season 2" }),
    tournament(2, { championship_id: 15, championship_name: "β30", season: "β30" }),
    tournament(3, { championship_id: null, season: "β30" }),
  ];
  const seasons = tournamentSeasons(rows, "JP");
  const renamed = restoreTournamentSeason(seasons, championshipSeasonKey(12), "");
  assert.equal(renamed?.label, "Renamed Season");
  assert.deepEqual(selectedSeasonTournamentIds(renamed, null), [1]);
  assert.deepEqual(selectedSeasonTournamentIds(seasons.find(season => season.key === championshipSeasonKey(15)), null), [2]);
  assert.deepEqual(selectedSeasonTournamentIds(seasons.find(season => season.key === "legacy:β30"), null), [3]);
});
