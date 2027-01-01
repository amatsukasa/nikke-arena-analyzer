"""Static contracts for Phase 6C's shared match-result frontend."""
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[2]

class Phase6CFrontendContractTest(unittest.TestCase):
    def read(self,path): return (ROOT/path).read_text(encoding="utf-8")

    def test_both_modes_use_shared_editor(self):
        full=self.read("frontend/src/app/tournament/[id]/page.tsx")
        champion=self.read("frontend/src/components/ChampionTournamentRegistrationShell.tsx")
        for source in (full,champion): self.assertIn("<MatchResultEditor",source)
        editor=self.read("frontend/src/components/MatchResultEditor.tsx")
        for contract in ("TeamDisplay","リザルト画像を選択","未判定","上書き","未保存の勝敗修正"):
            self.assertIn(contract,editor)

    def test_champion_proxy_validates_ids_stage_slot_and_methods(self):
        policy=self.read("frontend/src/lib/championProxyPolicy.ts")
        self.assertIn('value === "quarterfinal"',policy)
        self.assertIn('stage === "quarterfinal" ? 4 : stage === "semifinal" ? 2 : 1',policy)
        put=self.read("frontend/src/app/api/tournaments/[id]/matches/[stage]/[slot]/route.ts")
        analyze=self.read("frontend/src/app/api/tournaments/[id]/matches/[stage]/[slot]/analyze/route.ts")
        self.assertIn("export async function PUT",put)
        self.assertNotIn("export async function POST",put)
        self.assertIn("export async function POST",analyze)
        for source in (put,analyze):
            self.assertIn("parsePositiveInteger",source)
            self.assertIn("parseChampionMatchStage",source)
            self.assertIn("parseChampionMatchSlot",source)

    def test_champion_uses_backend_status_and_fixed_participants(self):
        shell=self.read("frontend/src/components/ChampionTournamentRegistrationShell.tsx")
        self.assertIn("selectedMatch.attacker.id",shell)
        self.assertIn("selectedMatch.defender.id",shell)
        self.assertIn('selectedMatch.status==="complete"',shell)
        self.assertIn("championDependentLabels",shell)
        self.assertNotIn("attacker_id:",shell)
        self.assertNotIn("defender_id:",shell)

    def test_pure_match_contract_has_seven_slots_and_majority(self):
        source=self.read("frontend/src/lib/matchRegistration.ts")
        self.assertEqual(source.count('["quarterfinal",'),4)
        self.assertEqual(source.count('["semifinal",'),2)
        self.assertEqual(source.count('["final",'),1)
        self.assertIn('rounds.length !== 5',source)
        self.assertIn('>= 3 ? "left" : "right"',source)

    def test_unresolved_select_is_normalized_to_null_and_blocks_save(self):
        editor=self.read("frontend/src/components/MatchResultEditor.tsx")
        row=self.read("frontend/src/components/MatchRoundRow.tsx")
        contract=self.read("frontend/src/lib/matchRegistration.ts")
        bulk_card=self.read("frontend/src/app/tournament/[id]/bulk-match-results/ReviewCard.tsx")
        bulk_editor=self.read("frontend/src/app/tournament/[id]/bulk-match-results/BulkMatchLab.tsx")
        bulk_save=self.read("frontend/src/lib/bulkMatchSave.ts")
        for caller in (editor, bulk_card):
            self.assertIn("<MatchRoundRow",caller)
        self.assertIn('onChange(normalizeRoundSelection(event.target.value))',row)
        self.assertIn('value === "left" || value === "right" ? value : null',contract)
        self.assertGreaterEqual(contract.count('round.winner !== "left" && round.winner !== "right"'),2)
        self.assertIn('disabled={busy||issues.length>0||!winner}',editor)
        self.assertIn('if (!result || busy || issues.length || !winner) return;',editor)
        self.assertIn("plan=makeSavePlan(images,current,filter)",bulk_editor)
        self.assertIn("if (!row.ready || !row.node) return null;",bulk_save)

    def test_publication_frontend_shows_champion_counts_and_structured_errors(self):
        manage=self.read("frontend/src/app/tournaments/manage/page.tsx")
        helper=self.read("frontend/src/lib/publication.ts")
        for value in ("counts.players", "counts.complete_players", "counts.teams", "counts.matches", "counts.round_results"):
            self.assertIn(value,helper)
        self.assertIn("error.code",helper)
        self.assertIn("error.message",helper)
        self.assertIn("publicationSummary(readiness)",manage)
        self.assertIn("publicationErrorLines(readiness)",manage)

    def test_adoption_display_uses_player_count_and_actual_denominator(self):
        helper=self.read("frontend/src/lib/adoptionRate.ts")
        self.assertIn("entry.adoption_rate",helper)
        self.assertIn("entry.player_count",helper)
        self.assertIn("totalRegisteredPlayers",helper)
        for path in ("frontend/src/app/Dashboard.tsx", "frontend/src/app/tournament/[id]/dashboard/page.tsx"):
            source=self.read(path)
            self.assertNotIn("const totalPlayers = 64",source)
            self.assertIn("<TeamAdoptionRanking",source)
        ranking=self.read("frontend/src/components/TeamAdoptionRanking.tsx")
        self.assertIn("adoptionDisplay(team, totalRegisteredPlayers)",ranking)
        self.assertIn("t('team.rankingTitle')",ranking)

    def test_mirror_matchup_history_expands_both_participation_sides(self):
        helper=self.read("frontend/src/lib/teamMatchupPerspective.ts")
        self.assertIn("attackerMatches",helper)
        self.assertIn("defenderMatches",helper)
        self.assertIn("...(attackerMatches ? [true] : [])",helper)
        self.assertIn("...(defenderMatches ? [false] : [])",helper)
        self.assertIn('${match.match_id}:${match.round_number}:${isAttacker ? "attacker" : "defender"}',helper)
        self.assertIn("match.attacker_player_id",helper)
        self.assertIn("match.defender_player_id",helper)
        for path in ("frontend/src/app/Dashboard.tsx", "frontend/src/app/tournament/[id]/dashboard/page.tsx"):
            source=self.read(path)
            self.assertIn("teamMatchupPerspective",source)
        history=self.read("frontend/src/components/TeamMatchupHistory.tsx")
        self.assertIn("match.participationKey",history)

    def test_cross_matchups_are_lazy_abortable_and_retryable(self):
        source=self.read("frontend/src/app/Dashboard.tsx")
        self.assertIn('if (activeTab !== "matchups") return;',source)
        self.assertNotIn('activeTab !== "matchups" && activeTab !== "team_winrate"',source)
        self.assertIn("new AbortController()",source)
        self.assertIn("signal: controller.signal",source)
        self.assertIn("setMatchups([])",source)
        self.assertIn("setMatchupsLoadedKey(\"\")",source)
        self.assertIn("setMatchupsRetry(value => value + 1)",source)
        self.assertIn('role="status"',source)
        self.assertIn('role="alert"',source)

    def test_shared_public_analysis_components_preserve_ui_contracts(self):
        top=self.read("frontend/src/app/Dashboard.tsx")
        tournament=self.read("frontend/src/app/tournament/[id]/dashboard/page.tsx")
        for source in (top,tournament):
            self.assertIn("<TeamPositionAnalysis",source)
            self.assertIn("<TeamAdoptionRanking",source)
            self.assertIn("<TeamMatchupHistory",source)
            self.assertNotIn("この編成を採用した指揮官",source)

        positions=self.read("frontend/src/components/TeamPositionAnalysis.tsx")
        self.assertIn("stat.best_result",positions)
        self.assertIn("tournamentResultLabel",positions)
        self.assertIn("t('common.noData')",positions)

        results=self.read("frontend/src/lib/tournamentResult.ts")
        for code,label in (("best64","ベスト64"),("best32","ベスト32"),("best16","ベスト16"),("best8","ベスト8"),("best4","ベスト4"),("runner_up","準優勝"),("champion","優勝")):
            self.assertIn(f'{code}: "{label}"',results)

    def test_public_analysis_tab_labels_change_without_changing_tab_ids(self):
        for path in ("frontend/src/app/Dashboard.tsx", "frontend/src/app/tournament/[id]/dashboard/page.tsx"):
            source=self.read(path)
            for tab_id,label in (("team_winrate","Win Rate"),("matchups","Details"),("search","Team Search"),("overview","Trends")):
                self.assertIn(f'setActiveTab("{tab_id}")',source)
                self.assertIn(f"<span>{label}</span>",source)

    def test_trend_and_team_adoption_labels_keep_distinct_counts(self):
        trend=self.read("frontend/src/components/CharacterUsageByResultRanking.tsx")
        self.assertNotIn("採用Player数",trend)
        ranking=self.read("frontend/src/components/TeamAdoptionRanking.tsx")
        self.assertIn("adoption.adoptionRate.toFixed(1)",ranking)
        self.assertIn("adoption.totalRegisteredPlayers",ranking)
        self.assertIn("adoption.playerCount",ranking)
        helper=self.read("frontend/src/lib/adoptionRate.ts")
        self.assertIn("entry.player_count",helper)

    def test_matchup_history_displays_both_side_results_responsively(self):
        history=self.read("frontend/src/components/TeamMatchupHistory.tsx")
        self.assertIn("matchupSideResults(match)",history)
        self.assertIn("resultBadge(sideResults.attacker, match.isAttacker, t('match.attack'))",history)
        self.assertIn("resultBadge(sideResults.defender, !match.isAttacker, t('match.defense'))",history)
        self.assertIn("xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]",history)
        self.assertIn("grid-cols-[2.5rem_auto] items-center justify-center",history)
        self.assertIn('data-matchup-side="attacker"',history)
        self.assertIn('data-matchup-side="defender"',history)
        self.assertEqual(history.count("w-fit max-w-full min-w-0 justify-self-center"),2)
        self.assertIn('data-matchup-characters="attacker"',history)
        self.assertIn('data-matchup-characters="defender"',history)
        self.assertEqual(history.count("[&>div]:justify-center"),2)
        self.assertIn("row-start-1 justify-self-center xl:block",history)
        self.assertIn("row-start-3 justify-self-center xl:block",history)
        self.assertIn("bg-purple-500/10 ring-2 ring-purple-400/60",history)
        self.assertEqual(history.count("t('match.target')"),2)
        self.assertNotIn("overflow-x-auto",history)

    def test_matchup_history_formats_champion_stages_without_changing_match_identity(self):
        history=self.read("frontend/src/components/TeamMatchupHistory.tsx")
        formatter=self.read("frontend/src/lib/matchStageDisplay.ts")
        top=self.read("frontend/src/app/Dashboard.tsx")
        tournament=self.read("frontend/src/app/tournament/[id]/dashboard/page.tsx")
        self.assertIn("formatMatchStageForDisplay",history)
        self.assertIn("sortUniqueMatchStageDisplays",history)
        self.assertIn("MatchStageBadge",history)
        self.assertIn("tournamentResultClass",history)
        self.assertIn("registrationScopeByTournamentId",history)
        self.assertIn("match.participationKey",history)
        self.assertIn("match.displayStage",history)
        self.assertIn('registrationScope !== "champion_8"',formatter)
        for raw,label in (("QF[1-4]","ベスト8"),("SF[1-2]","ベスト4"),("FINAL","FINAL")):
            self.assertIn(raw,formatter)
            self.assertIn(label,formatter)
        self.assertIn("registrationScopeByTournamentId={registrationScopeByTournamentId}",top)
        self.assertIn("registrationScope={tournament?.registration_scope}",tournament)
        self.assertNotIn("formatMatchStageForDisplay",top)
        self.assertNotIn("formatMatchStageForDisplay",tournament)

    def test_synergy_picker_uses_count_disables_unavailable_and_resets_by_analysis_key(self):
        picker=self.read("frontend/src/components/SynergyCharacterPicker.tsx")
        helper=self.read("frontend/src/lib/synergyCharacters.ts")
        pagination=self.read("frontend/src/components/PaginatedTeamList.tsx")
        self.assertIn("mapAndSortSelectableSynergyCharacters",picker)
        self.assertIn("disabled={disabled}",picker)
        self.assertIn("cursor-not-allowed",picker)
        self.assertIn("grayscale",picker)
        self.assertIn("t('synergy.unavailable')",picker)
        self.assertNotIn("player_count ??",helper)
        self.assertIn("entry.count ?? 0",helper)
        self.assertIn('Intl.Collator("ja"',helper)
        self.assertIn("right.count - left.count",helper)
        self.assertIn("requestGenerationRef",pagination)
        self.assertIn("controller.signal",pagination)
        self.assertIn("excludedCharacterIds",pagination)
        self.assertIn("excluded_character_ids",pagination)
        self.assertIn("transitionSynergySelection",picker)
        self.assertIn('usageState === "ready" && options.length === 0',picker)
        self.assertIn("t('synergy.noAvailable')",picker)
        self.assertIn("reconcileSynergySelection",picker)
        self.assertIn('data-state={unavailable ? "unavailable" : isIncluded ? "include" : isExcluded ? "exclude" : "none"}',picker)
        self.assertIn("t('synergy.limitNotice')",picker)
        self.assertIn("✅",picker)
        self.assertIn("✕",picker)
        self.assertIn("focus-visible:ring-2",picker)
        self.assertEqual(picker.count("t('synergy.instructions')"),1)
        self.assertIn("t('search.target')",picker)
        self.assertIn("t('search.exclude')",picker)
        self.assertIn("t('synergy.clearSelection')",picker)
        self.assertIn("t('synergy.availableOnly')",picker)
        self.assertNotIn("includedCount === 1",picker)
        self.assertNotIn("※検索対象が1人だけの場合は、もう一度タップすると選択解除されます",picker)
        for path in ("frontend/src/app/Dashboard.tsx", "frontend/src/app/tournament/[id]/dashboard/page.tsx"):
            source=self.read(path)
            self.assertIn("<SynergyCharacterPicker",source)
            self.assertIn("<SynergyPickerInstructions />",source)
            self.assertIn("useResetSynergyOnAnalysisChange",source)
            self.assertIn("excludedCharacterIds={excludedCharacterIds}",source)
            self.assertIn("t('search.selectOne')",source)
            self.assertNotIn("キャラクターを選択して編成を逆引き",source)

if __name__=="__main__": unittest.main()
