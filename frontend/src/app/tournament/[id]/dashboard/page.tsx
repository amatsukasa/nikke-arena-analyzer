"use client";

import { tournamentResultClass } from "@/lib/tournamentResult";
import { BuilderTeamSearch, TeamSearchPanel, TeamWinRatePanel, useTeamSearchFilters, useTeamWinRateFilters } from "@/components/TeamAnalysisPanels";
import { BookmarkProvider, BookmarksPanel, BookmarksTab } from "@/components/TeamBookmarks";
import { detailsKey, type Lineup } from "@/lib/teamBookmarks";
import type { SquadSearch } from "@/lib/squadBuilder";
import SquadAutoBuilder from "@/components/SquadAutoBuilder";
import { BuilderTab } from "@/components/SquadBuilder";
import CompositionDetails from "@/components/CompositionDetails";
import TrendsRankings from "@/components/TrendsRankings";
import TournamentSummary from "@/components/TournamentSummary";
import type { SummaryHighlightsData } from "@/lib/seasonSummary";
import {useTeamSearchUsage} from "@/hooks/useTeamSearchUsage";
import { useTeamDetailsUrl } from "@/hooks/useTeamDetailsUrl";
import { TeamRegistrationUsage, CommanderResultBadge, TeamBestResults } from "@/components/TeamStatisticsMeaning";
export const dynamic = 'force-dynamic';
import { usePrivatePlayerNames } from "@/hooks/usePrivatePlayerNames";
import PrivatePlayerNameEditor from "@/components/PrivatePlayerNameEditor";

import { Fragment, useState, useEffect, useRef } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Layers3, ChevronDown, ChevronLeft, TrendingUp, Users, Swords, Search, X, Trophy, ShieldAlert, User as UserIcon, Globe } from "lucide-react";
import Link from "../../../../components/LocalizedLink";
import SharedTeamDisplay from "../../../../components/TeamDisplay";
import CharacterUsageByResultRanking from "../../../../components/CharacterUsageByResultRanking";
import TeamAdoptionRanking from "../../../../components/TeamAdoptionRanking";
import { useResetSynergyOnAnalysisChange } from "../../../../components/SynergyCharacterPicker";
import { getCharIconUrl } from "@/utils/charIcon";
import { useI18n } from "@/i18n/I18nProvider";
import { localizedTournamentResult } from "@/lib/tournamentResult";
import { readBrowserStorage, writeBrowserStorage } from "@/lib/browserStorage";

type DashboardTab = "builder" | "bookmarks" | "review" | "summary" | "my_dashboard" | "overview" | "winrate" | "team_winrate" | "matchups" | "search" | "best8";
const TOURNAMENT_TABS = new Set<DashboardTab>([
  "review",
  "summary",
  "bookmarks",
  "builder",
  "team_winrate",
  "matchups",
  "search",
  "overview",
  "winrate",
  "my_dashboard",
  "best8",
]);

export default function Dashboard() { return <BookmarkProvider><DashboardView/></BookmarkProvider>; }

type PhaseViewProps = {phaseOverride?:string;embedded?:boolean;activeTabOverride?:DashboardTab;selectedSeedOverride?:number;onActiveTabChange?:(tab:DashboardTab)=>void};
function DashboardView({phaseOverride,embedded=false,activeTabOverride,selectedSeedOverride,onActiveTabChange}:PhaseViewProps) {
  const { t } = useI18n();
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params.id;
  const privateNames=usePrivatePlayerNames(Number(id));
  const registrationMode = phaseOverride ?? (["legacy","initial","best8","league","championship","final"].includes(searchParams.get("registration_phase") || "") ? searchParams.get("registration_phase")! : "all");
  const requestedRegistrationPhase = registrationMode === "all" ? "initial" : registrationMode === "best8" ? "championship" : registrationMode;
  const phaseFetch = (input: string, options?: RequestInit) => {
    const scoped = /\/api\/tournaments\/\d+\/dashboard\//.test(input);
    return fetch(scoped ? `${input}${input.includes("?")?"&":"?"}registration_phase=${registrationMode === "all" && ["overview","matchups","best8","my_dashboard"].includes(activeTab) && /\/dashboard\/(stats|matchups|best8-decks|player-stats)(?:\?|$)/.test(input) ? "all" : registrationPhase}` : input, options);
  };

  // URLクエリパラメータから初期タブ・編成を復元（キャラ詳細ページからの遷移用）
  const requestedTab = searchParams.get("tab") as DashboardTab | null;
  const initialTab = requestedTab && TOURNAMENT_TABS.has(requestedTab)
    ? requestedTab
    : "review";
  const { initialTeam, initialSynergy, writeTeamDetailsUrl } = useTeamDetailsUrl();

  const [tournament, setTournament] = useState<any>(null);
  const registrationPhase = tournament && !tournament.deck_registration_phases ? "legacy" :
    requestedRegistrationPhase === "initial" ? (registrationMode === "all" && tournament?.registration_scope === "champion_8" ? "championship" : "league") : requestedRegistrationPhase;
  const showAllPhases = !embedded && Boolean(tournament?.deck_registration_phases) && registrationMode === "all" && activeTabOverride !== "winrate";
  const [stats, setStats] = useState<any>(null);
  const [allCharacters, setAllCharacters] = useState<any[]>([]);
  const [bracketData, setBracketData] = useState<any>(null);
  const [myPlayerDetails, setMyPlayerDetails] = useState<any>(null);
  const [best8Data, setBest8Data] = useState<any[]>([]);
  const [dashboardSummary, setDashboardSummary] = useState<any>(null);
  const [summaryHighlights, setSummaryHighlights] = useState<SummaryHighlightsData | null>(null);
  const [isPrivateTournament, setIsPrivateTournament] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState("");

  const [authError, setAuthError] = useState(false);
  
  const [storedActiveTab, setStoredActiveTab] = useState<DashboardTab>(initialTab);
  // Initial readiness may choose a default once; a user's tab choice always wins.
  const tabSelectionTournament = useRef<string | null>(null);
  const setActiveTab=(tab:DashboardTab)=>{tabSelectionTournament.current=String(id);setStoredActiveTab(tab);if(embedded)onActiveTabChange?.(tab);};
  const activeTab=activeTabOverride??storedActiveTab;

  // For matchups
  const [savedLineup, setSavedLineup] = useState<Lineup | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<string>(initialTeam || "");
  const [detailPhase, setDetailPhase] = useState(() => searchParams.get("detail_phase") ?? registrationMode);

  // For search
  const [includedCharacterIds, setIncludedCharacterIds] = useState<number[]>(initialSynergy);
  const [excludedCharacterIds, setExcludedCharacterIds] = useState<number[]>([]);

  // For winrate filters
  const [winrateMinMatches, setWinrateMinMatches] = useState<number>(1);
  const [winrateBurstPhase, setWinrateBurstPhase] = useState<string>("");
  const [winrateWeapon, setWinrateWeapon] = useState<string>("");
  const [winrateElement, setWinrateElement] = useState<string>("");
  const [winrateManufacturer, setWinrateManufacturer] = useState<string>("");

  // For team filters
  const winRateFilters = useTeamWinRateFilters(0);
  const searchFilters = useTeamSearchFilters();
  const [builderSearch, setBuilderSearch] = useState<SquadSearch | null>(null);
  const fromBuilder = (request:SquadSearch) => {
    setBuilderSearch(request);
    setActiveTab("search");
    window.scrollTo(0,0);
  };
  const backToBuilder = () => {
    setActiveTab("builder");
    setBuilderSearch(null);
    const target=builderSearch?.target;
    if(target==null)window.scrollTo(0,0);
    else requestAnimationFrame(()=>document.getElementById("builder-row-"+target)?.scrollIntoView({block:"center"}));
  };
  
  // For Character Modal
  const [selectedCharId, setSelectedCharId] = useState<number | null>(null);

  const handleTeamClick = (canonicalId: string, team?: any) => {
    if (!canonicalId) return;
    setSavedLineup(null);
    const phase = team?.registration_phase ?? "all";
    setSelectedTeam(canonicalId);
    setDetailPhase(phase);
    setActiveTab("matchups");
    setSelectedCharId(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    writeTeamDetailsUrl(canonicalId, phase, includedCharacterIds);
  };

  // 分析対象のシード番号 (1-64)
  const [storedSelectedSeed, setSelectedSeed] = useState<number>(1);
  const selectedSeed=selectedSeedOverride??storedSelectedSeed;
  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const seeds = Array.from({length: 64}, (_, i) => i + 1);

  // 1. 初回読み込み時に localStorage からシードを復元
  useEffect(() => {
    const savedSeed = readBrowserStorage(`nikke_dashboard_seed_${id}`);
    if (savedSeed) {
      setSelectedSeed(parseInt(savedSeed));
    }
    setIsFirstLoad(false);
  }, [id]);

  // 2. シードが変更されたら localStorage に保存
  useEffect(() => {
    if (!isFirstLoad) {
      writeBrowserStorage(`nikke_dashboard_seed_${id}`, selectedSeed.toString());
    }
  }, [selectedSeed, id, isFirstLoad]);

  useEffect(() => {
    if (activeTab === "my_dashboard") {
      setMyPlayerDetails(null);
    }
  }, [selectedSeed, activeTab]);

  const [tournamentId, setTournamentId] = useState<number | null>(null);
  const analysisKey = tournamentId ? `tournament|${tournamentId}|${registrationPhase}` : null;
  useResetSynergyOnAnalysisChange(analysisKey, () => {
    setIncludedCharacterIds([]);
    setExcludedCharacterIds([]);
  });

  useEffect(() => {
    if (isFirstLoad) return;
    if (id) {
      setTournamentId(parseInt(id as string));
    }
  }, [id, isFirstLoad]);

  useEffect(() => {
    if (isFirstLoad || !tournamentId) return;

    const controller = new AbortController();
    const fetchCharacters = async () => {
      try {
        const charsRes = await phaseFetch("/api/characters", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!charsRes.ok) {
          setDataError("大会ダッシュボードのデータを取得できませんでした。");
          return;
        }
        setAllCharacters(await charsRes.json());
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error(error);
        setDataError("大会ダッシュボードのデータを取得できませんでした。");
      }
    };
    void fetchCharacters();
    return () => controller.abort();
  }, [isFirstLoad, tournamentId]);

  // Keep tournament format metadata during tab refreshes (especially 8-player
  // mode); clear it only when navigating to a different tournament.
  useEffect(() => { setTournament(null); }, [tournamentId]);

  useEffect(() => {
    if (isFirstLoad || !tournamentId) return;

    const controller = new AbortController();
    setStats(null);
    setDashboardSummary(null);
    setSummaryHighlights(null);
    setBracketData(null);
    setMyPlayerDetails(null);
    const fetchData = async () => {
      setLoading(true);
      setDataError("");
      try {
        const token = readBrowserStorage("token");
        const authHeaders: any = token ? { "Authorization": `Bearer ${token}` } : {};
        const timestamp = Date.now();
        
        const tournUrl = `/api/tournaments/${tournamentId}?t=${timestamp}`;
        const tournRes = await phaseFetch(tournUrl, { cache: 'no-store', headers: authHeaders, signal: controller.signal });
        if (!tournRes.ok) {
          // Tournament detail access intentionally returns 404 for anonymous
          // and unrelated users, irrespective of publication status.
          setDataError("大会ダッシュボードを表示できません。");
          setLoading(false);
          return;
        }
        const tournData = await tournRes.json();
        setTournament(tournData);
        setIsPrivateTournament(true);

        const summaryQuery = activeTab === "summary" ? "highlights_only=true" : `t=${timestamp}`;
        const urls = [
          `/api/tournaments/${tournamentId}/dashboard/summary?${summaryQuery}`,
          `/api/tournaments/${tournamentId}/bracket?t=${timestamp}`,
          `/api/tournaments/${tournamentId}/dashboard/player-stats?seed=${selectedSeed}&t=${timestamp}`,
          `/api/tournaments/${tournamentId}/dashboard/best8-decks?t=${timestamp}`,
          `/api/tournaments/${tournamentId}/dashboard/stats?t=${timestamp}`
        ];
        const requestedUrls = ["summary", "overview", "team_winrate", "search", "matchups", "bookmarks", "builder"].includes(activeTab) ? urls.slice(0,2) : !embedded && registrationMode === "all" && tournData.deck_registration_phases && !(["winrate","team_winrate","bookmarks","builder","search","overview","matchups","best8","my_dashboard"].includes(activeTab)) ? urls.slice(0,2) : urls;
        const responses = await Promise.all(requestedUrls.map(url => phaseFetch(url, { cache: 'no-store', headers: authHeaders, signal: controller.signal })));

        for (let i = 0; i < responses.length; i++) {
          const res = responses[i];
          if (!res.ok) {
            if (res.status === 401) {
              setAuthError(true);
              setLoading(false);
              return;
            }
            const text = await res.text();
            console.error("API error", res.status, urls[i], text.slice(0, 300));
          }
        }

        if (responses.some(res => !res.ok)) {
          setDataError("大会ダッシュボードのデータを取得できませんでした。");
          setLoading(false);
          return;
        }

        const [summaryData, bracketDataRaw, detailsData = null, best8DataRaw = [], statsData = null] = await Promise.all(
          responses.map(res => res.json())
        );

        if (activeTab === "summary") setSummaryHighlights(summaryData);
        else setDashboardSummary(summaryData);
        setBracketData(bracketDataRaw);
        setMyPlayerDetails(detailsData);
        setBest8Data(best8DataRaw);
        setStats(statsData);
        if (!embedded && !requestedTab && tabSelectionTournament.current !== String(id)) {
          tabSelectionTournament.current = String(id);
          setStoredActiveTab(summaryData?.readiness?.can_publish === false ? "review" : "team_winrate");
        }
        
        if (statsData?.team_usage && statsData.team_usage.length > 0) {
          setSelectedTeam(current => current || statsData.team_usage[0].canonical_id);
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        console.error(e);
        setDataError(e instanceof Error ? e.message : "大会ダッシュボードのデータを取得できませんでした。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    fetchData();
    return () => controller.abort();
  }, [id, isFirstLoad, tournamentId, requestedTab, registrationPhase, activeTab]);

  useEffect(() => {
    if (showAllPhases && !(["winrate","team_winrate","search","overview","matchups","best8","my_dashboard"].includes(activeTab))) return;
    if (!isPrivateTournament || !tournamentId || stats || activeTab !== "winrate") return;

    const fetchCharacterWinrates = async () => {
      setAnalysisLoading(true);
      try {
        const token = readBrowserStorage("token");
        const authHeaders: any = token ? { "Authorization": `Bearer ${token}` } : {};
        const url = `/api/tournaments/${tournamentId}/dashboard/character-winrates?t=${Date.now()}`;
        const res = await phaseFetch(url, { cache: "no-store", headers: authHeaders });
        if (!res.ok) {
          if (res.status === 401) setAuthError(true);
          else console.error("API error", res.status, url, (await res.text()).slice(0, 300));
          return;
        }
        const data = await res.json();
        const characterUsage = data.character_winrates || data.character_stats || [];
        setStats({
          character_usage: characterUsage,
          character_stats: characterUsage,
          team_usage: [],
        });
      } catch (e) {
        console.error(e);
      } finally {
        setAnalysisLoading(false);
      }
    };

    fetchCharacterWinrates();
  }, [activeTab, isPrivateTournament, tournamentId, stats]);

  useEffect(() => {
    if (showAllPhases && !(["winrate","team_winrate","search","overview","matchups","best8","my_dashboard"].includes(activeTab))) return;
    if (!tournamentId || activeTab !== "my_dashboard") return;
    if (bracketData && myPlayerDetails) return;

    const fetchMyDashboard = async () => {
      setAnalysisLoading(true);
      try {
        const token = readBrowserStorage("token");
        const authHeaders: any = token ? { "Authorization": `Bearer ${token}` } : {};
        const timestamp = Date.now();
        const urls = [
          `/api/tournaments/${tournamentId}/bracket?t=${timestamp}`,
          `/api/tournaments/${tournamentId}/dashboard/player-stats?seed=${selectedSeed}&t=${timestamp}`,
        ];
        const responses = await Promise.all(urls.map(url => phaseFetch(url, { cache: "no-store", headers: authHeaders })));
        for (let i = 0; i < responses.length; i++) {
          if (!responses[i].ok) {
            if (responses[i].status === 401) setAuthError(true);
            else console.error("API error", responses[i].status, urls[i], (await responses[i].text()).slice(0, 300));
            return;
          }
        }
        const [bracketDataRaw, detailsData] = await Promise.all(responses.map(res => res.json()));
        setBracketData(bracketDataRaw);
        setMyPlayerDetails(detailsData);
      } catch (e) {
        console.error(e);
      } finally {
        setAnalysisLoading(false);
      }
    };

    fetchMyDashboard();
  }, [activeTab, tournamentId, selectedSeed, bracketData, myPlayerDetails]);

  useEffect(() => {
    if (showAllPhases && !(["winrate","team_winrate","search","overview","matchups","best8","my_dashboard"].includes(activeTab))) return;
    if (activeTab !== "best8" || !tournamentId) return;
    if (best8Data && best8Data.length > 0) return;

    const fetchBest8 = async () => {
      try {
        const token = readBrowserStorage("token");
        const authHeaders: any = token ? { "Authorization": `Bearer ${token}` } : {};
        const url = `/api/tournaments/${tournamentId}/dashboard/best8-decks?t=${Date.now()}`;
        const res = await phaseFetch(url, { cache: 'no-store', headers: authHeaders });
        if (!res.ok) {
          if (res.status === 401) {
            setAuthError(true);
            return;
          }
          const text = await res.text();
          console.error("API error", res.status, url, text.slice(0, 300));
          return;
        }
        const data = await res.json();
        setBest8Data(data);
      } catch (e) {
        console.error(e);
      }
    };
    fetchBest8();
  }, [activeTab, tournamentId, best8Data]);

  useEffect(() => {
    if (showAllPhases && !(["winrate","team_winrate","search","overview","matchups","best8","my_dashboard"].includes(activeTab))) return;
    if (!selectedCharId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedCharId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCharId]);



  const searchCandidates=useTeamSearchUsage(activeTab === "search",[Number(id)],Number(id));

  if (authError) return (
    <div className="min-h-screen bg-surface-inset flex flex-col items-center justify-center p-4">
      <div className="bg-surface/80 backdrop-blur-xl border border-tint/10 rounded-3xl p-8 max-w-md w-full text-center space-y-6 shadow-2xl">
        <div className="w-16 h-16 bg-blue-500/10 rounded-full flex items-center justify-center mx-auto text-info text-3xl">
          🔒
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-black text-heading">{t('dashboard.loginRequired')}</h2>
          <p className="text-subtle text-sm">
            {t('dashboard.loginDescription')}
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <Link
            href="/secret-login"
            className="w-full py-3 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-on-action font-bold rounded-xl shadow-lg shadow-blue-500/20 transition-all text-center"
          >
            {t('dashboard.loginAction')}
          </Link>
          <Link
            href={`/tournament/${id}`}
            className="w-full py-3 px-4 bg-tint/5 hover:bg-tint/10 text-muted font-bold rounded-xl transition-all text-center text-sm"
          >
            {t('dashboard.backBracket')}
          </Link>
        </div>
      </div>
    </div>
  );

  if (loading) return (
    <div className={embedded?"flex h-24 items-center justify-center":"flex h-screen items-center justify-center"}>
      <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full" />
    </div>
  );

  const collectionLabel = (value: string | null | undefined) => {
    const labels: Record<string, string> = {
      none: "なし",
      r_0_14: "R 0-14",
      r_15: "R 15",
      sr_0_14: "SR 0-14",
      sr_15: "SR 15",
      treasure_0_14: "宝物 0-14",
      treasure_15: "宝物 15",
      unknown: "判定不能",
    };
    return value ? labels[value] || "判定不能" : "未登録";
  };

  const collectionBadgeUrl = (value: string | null | undefined) => {
    const badgeFiles: Record<string, string> = {
      none: "none.png",
      r_0_14: "r-0-14.png",
      r_15: "r-15.png",
      sr_0_14: "sr-0-14.png",
      sr_15: "sr-15.png",
      treasure_0_14: "treasure-0-14.png",
      treasure_15: "treasure-15.png",
      unknown: "unknown.png",
    };
    return `/collection-badges/${value ? badgeFiles[value] || "unknown.png" : "unregistered.png"}`;
  };

  // Helper to render a team
  const TeamDisplay = ({
    charIds,
    allCharacters: charsParam,
    collectionLevels,
  }: {
    charIds: number[],
    allCharacters?: any[],
    collectionLevels?: Array<string | null>,
  }) => {
    const chars = charsParam || allCharacters;
    const displayChars = charIds.map(cid => chars.find((c: any) => c.id === cid) || { id: cid, name: String(cid), is_template_available: cid !== 9999 });
    return (
      <div className="flex space-x-2">
        {displayChars.map((c: any, i: number) => {
          if (c.id === 9999) {
            return (
              <div key={i} className="flex flex-col items-center space-y-1">
                <div className="w-10 h-10 rounded-lg bg-surface-raised/50 ring-1 ring-tint/5 overflow-hidden flex items-center justify-center opacity-50" aria-hidden="true">
                  <div className="text-quiet text-xs">-</div>
                </div>
                <span className="text-[9px] text-quiet w-10 truncate text-center" title={t('character.emptySlot')}>{t('character.emptySlot')}</span>
              </div>
            );
          }
          return (
            <div key={i} className="flex flex-col items-center space-y-1 cursor-pointer group" onClick={(e) => { e.stopPropagation(); setSelectedCharId(c.id); }}>
              <div className="relative w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 group-hover:ring-blue-500 overflow-hidden flex items-center justify-center transition-all">
                {getCharIconUrl(c) ? (
                  <img src={getCharIconUrl(c)} loading="lazy" decoding="async" alt={c?.name || t('common.unknown')} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[10px] text-quiet font-bold leading-tight text-center">{c?.name?.slice(0, 3) || t('common.unknown')}</span>
                )}
                {collectionLevels && (
                  <img
                    src={collectionBadgeUrl(collectionLevels[i])}
                    alt={`コレクション: ${collectionLabel(collectionLevels[i])}`}
                    title={`コレクション: ${collectionLabel(collectionLevels[i])}`}
                    className="absolute left-0 top-1/2 z-10 h-4 w-4 -translate-y-1/2 drop-shadow-md"
                  />
                )}
              </div>
              <span className="text-[9px] text-subtle w-10 truncate text-center" title={c?.name || t('common.unknown')}>{c?.name || t('common.unknown')}</span>
            </div>
          );
        })}
      </div>
    );
  };

  // --- Matchups logic ---

  // --- My Dashboard logic ---
  const mySeed = selectedSeed;
  let myPlayer: any = null;
  let myTournamentResult = "グループ1回戦出場 (Best 64)";
  
  if (bracketData && bracketData.groups) {
     // 1. Search in groups
     bracketData.groups.forEach((g: any, idx: number) => {
        const found = g.players.find((p:any) => (p.original_seed || p.seed) === mySeed && p.id !== null);
        if (found) {
           myPlayer = found;
           
           const reached_qf = g.qf_winners?.includes(myPlayer.id);
           const reached_sf = g.sf_winners?.includes(myPlayer.id);
           const reached_f = g.winner === myPlayer.id;
           
           const qf_played = g.qf_winners?.length > 0;
           const sf_played = g.sf_winners?.length > 0;
           const f_played = g.winner !== null;
           
           if (reached_f) {
              myTournamentResult = "グループ優勝 (Best 8 進出)";
           } else if (reached_sf) {
              if (f_played) myTournamentResult = "グループ決勝敗退 (Best 16)";
              else myTournamentResult = "グループ決勝進出 (Best 16)";
           } else if (reached_qf) {
              if (sf_played) myTournamentResult = "グループ準決勝敗退 (Best 32)";
              else myTournamentResult = "グループ準決勝進出 (Best 32)";
           } else {
              if (qf_played && !reached_qf) {
                 // To be absolutely precise we could check specific matchups, but generally if qf_winners has this group's winners,
                 // and the player is not in it, they lost.
                 myTournamentResult = "グループ1回戦敗退 (Best 64)";
              } else {
                 myTournamentResult = "グループ1回戦出場 (Best 64)";
              }
           }
        }
     });
     
     // 2. Search in champion finals if they advanced
     if (myPlayer && bracketData.champion_finals) {
        const cf = bracketData.champion_finals;
        if (cf.players.find((p:any) => p.id === myPlayer.id)) {
           const reached_cf_sf = cf.qf_winners?.includes(myPlayer.id); // Best 4
           const reached_cf_f = cf.sf_winners?.includes(myPlayer.id); // Final
           const is_champ = cf.winner === myPlayer.id;
           
           const cf_qf_played = cf.qf_winners?.length > 0;
           const cf_sf_played = cf.sf_winners?.length > 0;
           const cf_f_played = cf.winner !== null;

           if (is_champ) {
               myTournamentResult = "🏆 チャンピオン 🏆";
           } else if (reached_cf_f) {
               if (cf_f_played) myTournamentResult = "準優勝 (2位)";
               else myTournamentResult = "決勝進出 (2位以上確定)";
           } else if (reached_cf_sf) {
               if (cf_sf_played) myTournamentResult = "ベスト4";
               else myTournamentResult = "準決勝進出 (Best 4)";
           } else {
               if (cf_qf_played && !reached_cf_sf) {
                   myTournamentResult = "ベスト8敗退";
               } else {
                   myTournamentResult = "チャンピオン対抗戦出場 (Best 8)";
               }
           }
        }
     }
  }

  if (myPlayerDetails?.player) myPlayer = myPlayerDetails.player;
  if (myPlayerDetails?.result_code) myTournamentResult = localizedTournamentResult(myPlayerDetails.result_code,t) ?? "—";
  const myDecks = myPlayerDetails?.decks || [];
  const myRegistrationSets = myPlayerDetails?.registration_sets ?? [{registration_phase:registrationPhase,decks:myDecks}];
  const displayBest8Data = [...best8Data].filter(row=>!tournament?.deck_registration_phases || ["final","championship"].includes(row.registration_phase)).sort((a,b)=>{
    const phaseOrder = tournament?.deck_registration_phases ? Number(a.registration_phase!=="final")-Number(b.registration_phase!=="final") : 0;
    return phaseOrder || (a.sort_score ?? 999)-(b.sort_score ?? 999) || (a.player.original_seed ?? a.player.seed ?? 0)-(b.player.original_seed ?? b.player.seed ?? 0);
  });

  // 横断モード非対応タブでは選択UIを表示しない
  const showTournamentSelector = activeTab !== "my_dashboard" && activeTab !== "best8";

  const Container = embedded ? "section" : "main";
  const formatWinRate = (value:number|null|undefined) => value == null ? t("stats.noMatchRecords") : `${value}%`;
  return (
    <Container className={embedded?"space-y-6":"p-6 md:p-12 max-w-6xl mx-auto space-y-8 pb-24 overflow-x-hidden"}>
      {!embedded&&<>
      {/* Header */}
      <div className="flex items-center space-x-4 mb-8">
        <Link href={`/tournament/${id}`}>
          <div className="p-2 bg-surface-raised hover:bg-surface-hover rounded-full transition-colors cursor-pointer ring-1 ring-tint/10 shadow-lg">
            <ChevronLeft size={24} className="text-muted" />
          </div>
        </Link>
        <div className="flex-1">
          <h1 className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-info to-success">
            {t('dashboard.analysis')}
          </h1>
          <p className="text-subtle text-sm mt-1">{t('dashboard.analysisSubtitle', { tournament: tournament?.name || '' })}</p>
        </div>
        
        <div className="bg-surface/80 backdrop-blur-xl p-4 rounded-2xl ring-2 ring-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.3)] flex items-center space-x-4">
           <div className="text-right hidden md:block">
              <p className="text-[10px] text-quiet font-bold uppercase tracking-wider">{t('dashboard.targetPlayer')}</p>
              <p className="text-sm font-bold text-content-soft">{privateNames.name({seed:selectedSeed})}</p>
           </div>
           <select 
             value={selectedSeed}
             onChange={(e) => setSelectedSeed(parseInt(e.target.value))}
             className="bg-surface-raised border border-control-line rounded-lg px-3 py-2 text-sm font-bold text-field-ink focus:outline-none focus:ring-2 focus:ring-focus cursor-pointer hover:bg-surface-hover transition-all"
           >
             {seeds.map(s => (
                <option key={s} value={s}>{t('dashboard.showSeed', { seed: s })}{privateNames.players.find(p=>p.seed_number===s)?.private_name?` · ${privateNames.players.find(p=>p.seed_number===s)?.private_name}`:''}</option>
             ))}
           </select>
        </div>
      </div>

      <p className="text-xs text-subtle">{t("arenaPhases.overallProgressNotice")}</p>

      {/* 単体大会分析専用モード */}

      {/* Tabs */}
      <div className="flex bg-surface/80 backdrop-blur-xl p-1.5 rounded-2xl ring-1 ring-tint/10 shadow-2xl overflow-x-auto">
        <button
          onClick={() => setActiveTab("review")}
          aria-pressed={activeTab === "review"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-surface-active"
        >
          <ShieldAlert size={18} />
          <span>入力確認</span>
        </button>
        <button
          onClick={() => setActiveTab("summary")}
          aria-pressed={activeTab === "summary"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-blue-700"
        >
          <Layers3 size={18} />
          <span>Summary</span>
        </button>
        <button
          onClick={() => setActiveTab("team_winrate")}
          aria-pressed={activeTab === "team_winrate"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-pink-700"
        >
          <Users size={18} />
          <span>Win Rate</span>
        </button>
        <BookmarksTab active={activeTab === "bookmarks"} onClick={() => setActiveTab("bookmarks")}/>
            <BuilderTab active={activeTab === "builder"} onClick={backToBuilder}/>
        <button 
          onClick={() => setActiveTab("matchups")}
          aria-pressed={activeTab === "matchups"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-purple-700"
        >
          <Swords size={18} />
          <span>Details</span>
        </button>
        <button 
          onClick={() => { setBuilderSearch(null); setActiveTab("search"); }}
          aria-pressed={activeTab === "search"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-emerald-700"
        >
          <Search size={18} />
          <span>Team Search</span>
        </button>
        <button
          onClick={() => setActiveTab("overview")}
          aria-pressed={activeTab === "overview"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-blue-700"
        >
          <TrendingUp size={18} />
          <span>Trends</span>
        </button>
        <button
          onClick={() => setActiveTab("winrate")}
          aria-pressed={activeTab === "winrate"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-red-700"
        >
          <Trophy size={18} />
          <span>{t('dashboard.characterWinRateTab')}</span>
        </button>
        <button
          onClick={() => setActiveTab("my_dashboard")}
          aria-pressed={activeTab === "my_dashboard"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-amber-800"
        >
          <UserIcon size={18} />
          <span>{t('dashboard.playerStatsTab')}</span>
        </button>
        <button
          onClick={() => setActiveTab("best8")}
          aria-pressed={activeTab === "best8"}
          className="dashboard-tab control-focus flex items-center space-x-2 px-6 py-3 rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-indigo-700"
        >
          <Trophy size={18} />
          <span>{t("dashboard.best8Compositions")}</span>
        </button>
      </div>

      </>}
      {/* Content */}
      <div className={embedded?"space-y-6":"bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-6 md:p-8 rounded-3xl shadow-2xl min-h-[500px]"}>
        {dataError && (
          <div role="alert" className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm font-bold text-loss-emphasis">
            {dataError}
          </div>
        )}
        {!embedded && activeTab === "review" && (
          <div className="space-y-8 animate-in fade-in zoom-in-95 duration-300">
            <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 className="text-2xl font-black text-content">入力確認</h2>
                <p className="mt-1 text-sm text-subtle">{tournament?.name}</p>
              </div>
              <span className={`w-fit rounded-full px-3 py-1 text-xs font-bold ring-1 ${
                tournament?.publication_status === "published"
                  ? "bg-emerald-500/10 text-success-bright ring-emerald-500/30"
                  : "bg-amber-500/10 text-warning-bright ring-amber-500/30"
              }`}>
                {tournament?.publication_status === "published" ? "公開中" : "非公開"}
              </span>
            </div>

            {dashboardSummary ? (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                  <div className="rounded-2xl bg-surface-raised/50 p-5 ring-1 ring-tint/10">
                    <p className="text-xs font-bold text-quiet">登録済みプレイヤー</p>
                    <p className="mt-2 text-3xl font-black text-heading">
                      {dashboardSummary.registered_player_count}
                      <span className="text-lg text-quiet">/{dashboardSummary.expected_player_count ?? 64}</span>
                    </p>
                  </div>
                  <div className="rounded-2xl bg-surface-raised/50 p-5 ring-1 ring-tint/10">
                    <p className="text-xs font-bold text-quiet">登録済みラウンド</p>
                    <p className="mt-2 text-3xl font-black text-heading">
                      {dashboardSummary.readiness?.counts?.round_results ?? "-"}
                      <span className="text-lg text-quiet">/{tournament?.registration_scope === "champion_8" ? 35 : "-"}</span>
                    </p>
                  </div>
                  <div className="rounded-2xl bg-surface-raised/50 p-5 ring-1 ring-tint/10">
                    <p className="text-xs font-bold text-quiet">登録済み試合</p>
                    <p className="mt-2 text-3xl font-black text-heading">
                      {dashboardSummary.registered_match_count}
                      <span className="text-lg text-quiet">/{dashboardSummary.expected_match_count ?? 63}</span>
                    </p>
                  </div>
                  <div className="rounded-2xl bg-surface-raised/50 p-5 ring-1 ring-tint/10">
                    <p className="text-xs font-bold text-quiet">登録済みの編成</p>
                    <p className="mt-2 text-3xl font-black text-heading">
                      {dashboardSummary.registered_team_count ?? dashboardSummary.registered_representative_team_count}
                      <span className="text-lg text-quiet">/{dashboardSummary.expected_team_count ?? 320}</span>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <section className="rounded-2xl bg-surface-raised/40 p-5 ring-1 ring-tint/10">
                    <h3 className="mb-3 text-sm font-black text-content-soft">未登録シード</h3>
                    <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                      {(dashboardSummary.missing_seed_numbers || []).slice(0, 64).map((seed: number) => (
                        <span key={seed} className="rounded-md bg-surface px-2 py-1 text-xs font-bold text-subtle ring-1 ring-tint/5">
                          {seed}
                        </span>
                      ))}
                      {(dashboardSummary.missing_seed_numbers || []).length === 0 && (
                        <p className="text-sm text-quiet">なし</p>
                      )}
                    </div>
                  </section>

                  <section className="rounded-2xl bg-surface-raised/40 p-5 ring-1 ring-tint/10">
                    <h3 className="text-sm font-black text-content-soft">編成データ未作成のプレイヤー</h3>
                    <p className="mb-3 mt-1 text-xs text-quiet">PlayerレコードはあるがDeckSetなし</p>
                    <div className="max-h-44 space-y-2 overflow-y-auto">
                      {(dashboardSummary.players_without_decks || []).map((player: any) => (
                        <div key={player.id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-xs ring-1 ring-tint/5">
                          <span className="font-bold text-content-soft">Seed {player.seed_number}</span>
                          <span className="text-quiet">{privateNames.name(player)}</span>
                        </div>
                      ))}
                      {(dashboardSummary.players_without_decks || []).length === 0 && (
                        <p className="text-sm text-quiet">なし</p>
                      )}
                    </div>
                  </section>

                  <section className="rounded-2xl bg-surface-raised/40 p-5 ring-1 ring-tint/10">
                    <h3 className="mb-3 text-sm font-black text-content-soft">欠損っぽい編成</h3>
                    <div className="max-h-44 space-y-2 overflow-y-auto">
                      {(dashboardSummary.players_with_incomplete_decks || []).map((player: any) => (
                        <div key={player.id} className="rounded-lg bg-surface px-3 py-2 text-xs ring-1 ring-tint/5">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-content-soft">Seed {player.seed_number}</span>
                            <span className="text-quiet">{privateNames.name(player)}</span>
                          </div>
                          <p className="mt-1 text-quiet">Team {player.incomplete_team_numbers.join(", ")}</p>
                        </div>
                      ))}
                      {(dashboardSummary.players_with_incomplete_decks || []).length === 0 && (
                        <p className="text-sm text-quiet">なし</p>
                      )}
                    </div>
                  </section>
                </div>
              </>
            ) : (
              <div className="flex h-64 items-center justify-center">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-control-line border-t-transparent" />
              </div>
            )}
          </div>
        )}
        {!embedded && activeTab === "summary" && tournamentId && summaryHighlights && (
          <TournamentSummary key={tournamentId} tournamentId={tournamentId} data={summaryHighlights} characters={allCharacters} />
        )}
        {showAllPhases && activeTab !== "review" && !(["summary","winrate","team_winrate","bookmarks","builder","search","overview","matchups","best8","my_dashboard"].includes(activeTab)) ? <div className="space-y-10">
          <p className="text-sm text-subtle">{t("arenaPhases.separateStatisticsNotice")}</p>
          {(tournament.registration_scope==="champion_8"?["championship","final"]:["league","championship","final"]).map(phase=><section key={phase} className="space-y-5 border-t border-tint/10 pt-6">
            <h2 className="text-xl font-black text-info-bright">{t(`arenaPhases.${phase}`)}</h2>
            <DashboardView embedded phaseOverride={phase} activeTabOverride={activeTab} selectedSeedOverride={selectedSeed} onActiveTabChange={setActiveTab}/>
          </section>)}
        </div> : <>
        {(activeTab === "winrate" && !tournament) && (
          <div className="flex h-64 items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
          </div>
        )}
        
        {/* MY DASHBOARD TAB */}
        {activeTab === "my_dashboard" && (
           <div className="space-y-8 animate-in fade-in zoom-in-95 duration-300">
             <div className="text-center mb-8">
                <h2 className="text-2xl font-black text-content">プレイヤー成績</h2>
                <p className="text-subtle mt-1">シード番号: {selectedSeed}</p>
             </div>

             {myPlayer && myDecks.length > 0 ? (
                <div className="max-w-4xl mx-auto space-y-8">
                   {/* Profile Header */}
                   <div className="flex flex-col md:flex-row items-center bg-surface-raised/50 p-8 rounded-3xl ring-1 ring-tint/10 shadow-2xl space-y-6 md:space-y-0 md:space-x-8 relative overflow-hidden">
                      <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
                         <Trophy size={160} />
                      </div>
                      
                      <div className="w-32 h-32 rounded-full border-4 border-amber-500 shadow-[0_0_30px_rgba(245,158,11,0.3)] bg-surface overflow-hidden shrink-0 z-10 flex items-center justify-center">
                          {myPlayerDetails?.player?.icon_url ? (
                             <img src={myPlayerDetails.player.icon_url} alt="Player Icon" className="w-full h-full object-cover" />
                          ) : (
                             <div className="text-quiet">
                                <UserIcon size={64} />
                             </div>
                          )}
                       </div>

                      <div className="flex-1 text-center md:text-left z-10">
                         <p className="text-warning font-bold mb-1 text-sm tracking-widest uppercase">Player Profile</p>
                         <h3 className="text-4xl font-black text-heading mb-2">{privateNames.name(myPlayer)}</h3>
                         <div className="inline-block bg-amber-500/10 border border-amber-500/30 text-warning px-4 py-2 rounded-full font-black text-lg shadow-inner mt-2">
                            {myTournamentResult}
                         </div>
                      </div>
                   </div>

                   {/* Decks */}
                   {myRegistrationSets.map((set:any)=><section key={set.registration_phase} className="bg-surface-raised/30 p-6 md:p-8 rounded-3xl ring-1 ring-tint/5">
                      <h4 className="text-xl font-bold text-content-soft mb-6 flex items-center space-x-2">
                         <ShieldAlert className="text-info" />
                         <span>{set.registration_phase === "legacy" ? t("teamMeaning.legacy") : t(`arenaPhases.${set.registration_phase}`)}</span>
                      </h4>
                      <div className="space-y-4">
                         {set.decks.map((deck: any) => (
                            <div 
                              key={deck.team_number} 
                              onClick={() => handleTeamClick(deck.canonical_id, {...deck, registration_phase:set.registration_phase})}
                              className="flex flex-col md:flex-row items-center justify-between bg-surface-raised/50 hover:bg-surface-hover/60 transition-colors p-4 md:p-6 rounded-2xl ring-1 ring-tint/5 cursor-pointer"
                            >
                               <div className="flex items-center space-x-6 mb-4 md:mb-0">
                                  <div className="flex flex-col items-center justify-center w-12 h-12 rounded-xl bg-surface ring-1 ring-tint/10 shrink-0">
                                     <span className="text-[10px] text-quiet font-bold tracking-wider">TEAM</span>
                                     <span className="text-xl font-black text-content-soft">{deck.team_number}</span>
                                  </div>
                                  <SharedTeamDisplay
                                    charIds={deck.character_ids}
                                    allCharacters={allCharacters}
                                    collectionLevels={deck.collection_levels}
                                    onCharacterClick={setSelectedCharId}
                                  />
                               </div>
                               
                               <div className="flex flex-col items-end">
                                  <div className="flex items-center space-x-3 bg-surface px-4 py-2 rounded-xl ring-1 ring-tint/5">
                                     <div className="flex flex-col text-right">
                                        <span className="text-[10px] text-quiet font-bold uppercase">Win Rate</span>
                                        <span className={`text-xl font-black ${deck.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                                           {formatWinRate(deck.win_rate)}
                                        </span>
                                     </div>
                                     <div className="h-8 w-px bg-tint/10 mx-2"></div>
                                     <div className="flex flex-col text-left">
                                        <span className="text-xs font-bold text-success">{deck.wins} WIN</span>
                                        <span className="text-xs font-bold text-quiet">{deck.losses} LOSE</span>
                                     </div>
                                  </div>
                               </div>
                            </div>
                         ))}
                      </div>
                   </section>)}
                </div>
             ) : (
                <div className="flex flex-col items-center justify-center h-64 bg-surface-raised/30 rounded-3xl ring-1 ring-tint/5 border border-dashed border-line-strong">
                   <UserIcon size={48} className="text-quiet mb-4" />
                   <p className="text-xl font-bold text-subtle">まだ情報が登録されていません。</p>
                   <p className="text-quiet mt-2">トーナメント表からあなたの編成（シード {mySeed}）を登録してください。</p>
                </div>
             )}
           </div>
        )}

        {/* OVERVIEW TAB */}
        {activeTab === "overview" && <TrendsRankings formal={Boolean(tournament?.deck_registration_phases)} tournamentIds={[Number(id)]} privateTournamentId={Number(id)} allCharacters={allCharacters} onSelectCharacter={setSelectedCharId} onTeamClick={handleTeamClick}/>}

        {/* WINRATE TAB */}
        {activeTab === "winrate" && stats && (
           <div className="space-y-12 animate-in fade-in zoom-in-95 duration-300">
            <section>
              <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 space-y-4 md:space-y-0">
                <h2 className="text-xl font-bold text-heading flex items-center space-x-2">
                  <Trophy className="text-warning" />
                  <span>{t('dashboard.characterWinRateRanking')}</span>
                </h2>
                
                {/* フィルタコントロール群 */}
                <div className="flex flex-wrap gap-2 items-center">
                  <select
                    value={winrateMinMatches}
                    onChange={(e) => setWinrateMinMatches(Number(e.target.value))}
                    className="bg-surface-raised text-content-soft border border-control-line rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-focus"
                  >
                    {[1, 10, 30, 50, 100].map((count) => <option key={count} value={count}>{t('filter.matchesAtLeast', { count })}</option>)}
                  </select>
                  <select
                    value={winrateBurstPhase}
                    onChange={(e) => setWinrateBurstPhase(e.target.value)}
                    className="bg-surface-raised text-content-soft border border-control-line rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-focus"
                  >
                    <option value="">{t('filter.allBurst')}</option>
                    {[1, 2, 3].map((value) => <option key={value} value={value}>{t('filter.burstValue', { value })}</option>)}
                  </select>
                  <select
                    value={winrateWeapon}
                    onChange={(e) => setWinrateWeapon(e.target.value)}
                    className="bg-surface-raised text-content-soft border border-control-line rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-focus"
                  >
                    <option value="">{t('filter.allWeapons')}</option>
                    <option value="AR">AR</option>
                    <option value="SMG">SMG</option>
                    <option value="SG">SG</option>
                    <option value="RL">RL</option>
                    <option value="SR">SR</option>
                    <option value="MG">MG</option>
                  </select>
                  <select
                    value={winrateElement}
                    onChange={(e) => setWinrateElement(e.target.value)}
                    className="bg-surface-raised text-content-soft border border-control-line rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-focus"
                  >
                    <option value="">{t('filter.allElements')}</option>
                    <option value="灼熱">{t('element.fire')}</option>
                    <option value="水冷">{t('element.water')}</option>
                    <option value="風圧">{t('element.wind')}</option>
                    <option value="電撃">{t('element.electric')}</option>
                    <option value="鉄甲">{t('element.iron')}</option>
                  </select>
                  <select
                    value={winrateManufacturer}
                    onChange={(e) => setWinrateManufacturer(e.target.value)}
                    className="bg-surface-raised text-content-soft border border-control-line rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-focus"
                  >
                    <option value="">{t('filter.allManufacturers')}</option>
                    <option value="エリシオン">{t('manufacturer.elysion')}</option>
                    <option value="ミシリス">{t('manufacturer.missilis')}</option>
                    <option value="テトラ">{t('manufacturer.tetra')}</option>
                    <option value="ピルグリム">{t('manufacturer.pilgrim')}</option>
                    <option value="アブノーマル">{t('manufacturer.abnormal')}</option>
                  </select>
                </div>
              </div>

              {/* PC表示: テーブル */}
              <div className="hidden md:block overflow-x-auto rounded-xl ring-1 ring-tint/10 shadow-2xl bg-surface/50">
                <table className="w-full text-left border-collapse min-w-[900px]">
                  <thead>
                    <tr className="bg-surface-raised/80 text-subtle text-sm border-b border-tint/10">
                      <th className="p-4 font-medium text-center w-16">{t('stats.rank')}</th>
                      <th className="p-4 font-medium">{t('stats.character')}</th>
                      <th className="p-4 font-medium text-right w-32">{t('stats.winRate')}</th>
                      <th className="p-4 font-medium text-right w-32">{t('stats.recordWinsLosses')}</th>
                      <th className="p-4 font-medium text-center w-32">{t('teamMeaning.commanderResults')}</th>
                      <th className="p-4 font-medium text-right w-24">{t('stats.usageCount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-tint/5">
                    {[...stats.character_usage]
                      .filter((e: any) => {
                        if (e.total_matches < winrateMinMatches) return false;
                        const c = allCharacters.find(char => char.id === e.id);
                        if (!c) return true;
                        
                        if (winrateBurstPhase) {
                          const charBurst = String(c.burst_phase);
                          // バースト段階が一致するか、またはバーストA（全段階対応）であれば表示
                          if (charBurst !== winrateBurstPhase && charBurst !== "A") {
                            return false;
                          }
                        }
                        if (winrateWeapon && c.weapon !== winrateWeapon) return false;
                        if (winrateElement && c.element !== winrateElement) return false;
                        if (winrateManufacturer && c.manufacturer !== winrateManufacturer) return false;
                        
                        return true;
                      })
                      .sort((a: any, b: any) => b.win_rate - a.win_rate)
                      .map((entry: any, index: number) => {
                        const c = allCharacters.find(char => char.id === entry.id) || entry;
                        const resultClass = tournamentResultClass(entry.best_result);
                        return (
                          <tr key={index} className="hover:bg-tint/5 transition-colors cursor-pointer group" onClick={() => setSelectedCharId(c.id)}>
                            <td className="p-4 text-center">
                              <span className="text-quiet font-bold">{index + 1}</span>
                            </td>
                            <td className="p-4">
                              <div className="flex items-center space-x-3">
                                <div className="w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 overflow-hidden flex items-center justify-center shrink-0">
                                  {getCharIconUrl(c) ? (
                                    <img src={getCharIconUrl(c)} loading="lazy" decoding="async" alt={c.name} className="w-full h-full object-cover" />
                                  ) : (
                                    <span className="text-[10px] text-quiet font-bold">{c.name.slice(0,3)}</span>
                                  )}
                                </div>
                                <span className="font-bold text-content-soft">{c.name}</span>
                              </div>
                            </td>
                            <td className="p-4 text-right">
                              <span className={`text-xl font-black ${entry.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                                {formatWinRate(entry.win_rate)}
                              </span>
                            </td>
                            <td className="p-4 text-right">
                               <div className="flex flex-col text-xs font-bold">
                                  <span className="text-success">{entry.win_count} WIN</span>
                                  <span className="text-quiet">{entry.total_matches - entry.win_count} LOSE</span>
                               </div>
                            </td>
                            <td className="p-4 text-center">
                              {<CommanderResultBadge team={entry}/>}
                            </td>
                            <td className="p-4 text-right text-subtle font-bold">
                              {entry.count}
                            </td>
                          </tr>
                        );
                      })}
                    {stats.character_usage.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-quiet">{t('common.noData')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* スマホ表示: カード型 */}
              <div className="md:hidden space-y-3">
                {[...stats.character_usage]
                  .filter((e: any) => {
                    if (e.total_matches < winrateMinMatches) return false;
                    const c = allCharacters.find(char => char.id === e.id);
                    if (!c) return true;
                    
                    if (winrateBurstPhase) {
                      const charBurst = String(c.burst_phase);
                      if (charBurst !== winrateBurstPhase && charBurst !== "A") {
                        return false;
                      }
                    }
                    if (winrateWeapon && c.weapon !== winrateWeapon) return false;
                    if (winrateElement && c.element !== winrateElement) return false;
                    if (winrateManufacturer && c.manufacturer !== winrateManufacturer) return false;
                    
                    return true;
                  })
                  .sort((a: any, b: any) => b.win_rate - a.win_rate)
                  .map((entry: any, index: number) => {
                    const c = allCharacters.find(char => char.id === entry.id) || entry;
                    const resultClass = tournamentResultClass(entry.best_result);
                    return (
                      <div
                        key={index}
                        onClick={() => setSelectedCharId(c.id)}
                        className="bg-surface-raised/50 hover:bg-surface-hover/60 cursor-pointer transition-colors p-4 rounded-xl ring-1 ring-tint/10 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="text-quiet font-bold text-base shrink-0">#{index + 1}</span>
                          <div className="w-12 h-12 rounded-lg bg-surface-raised ring-1 ring-tint/10 overflow-hidden flex items-center justify-center shrink-0">
                            {getCharIconUrl(c) ? (
                              <img src={getCharIconUrl(c)} loading="lazy" decoding="async" alt={c.name} className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-xs text-quiet font-bold">{c.name.slice(0,3)}</span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-content truncate text-base">{c.name}</div>
                            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                              {<CommanderResultBadge team={entry}/>}
                              <span className="text-xs text-subtle">{t('stats.pickShort', { count: entry.count })}</span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className={`text-xl font-black ${entry.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                            {formatWinRate(entry.win_rate)}
                          </div>
                          <div className="text-[10px] font-bold text-subtle">
                            <span className="text-success">{entry.win_count}W</span>
                            {" / "}
                            <span className="text-loss">{entry.total_matches - entry.win_count}L</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                {stats.character_usage.length === 0 && (
                  <div className="p-8 text-center text-quiet bg-surface/50 rounded-xl">{t('common.noData')}</div>
                )}
              </div>
            </section>

          </div>
        )}

        {(activeTab === "builder" || builderSearch !== null) && <div hidden={activeTab !== "builder"}>
          <SquadAutoBuilder characters={allCharacters} tournaments={[]} privateId={Number(id)}
            season={tournament?.name} onSearch={fromBuilder}
            onBrowse={()=>setActiveTab("team_winrate")}/>
        </div>}

        {activeTab === "bookmarks" && <BookmarksPanel characters={allCharacters} onDetails={slots => {
          handleTeamClick(detailsKey(slots));
          setSavedLineup(slots);
        }}/>}

        {/* TEAM WINRATE TAB */}
        {activeTab === "team_winrate" && <TeamWinRatePanel scope={{ tournamentId: Number(id), tournamentIds: [Number(id)] }} formal={Boolean(tournament?.deck_registration_phases)}
          allCharacters={allCharacters} selectedTeam={selectedTeam} onTeamClick={handleTeamClick} filters={winRateFilters}/>}

        {activeTab === "matchups" && tournamentId && <CompositionDetails savedLineup={savedLineup}
          tournamentId={tournamentId} formal={Boolean(tournament?.deck_registration_phases)}
          phase={detailPhase} canonicalId={selectedTeam}
          onPhaseChange={setDetailPhase} onTeamChange={key => {
            setSavedLineup(null);
            setSelectedTeam(key);
            if (key) writeTeamDetailsUrl(key, detailPhase, includedCharacterIds);
          }}
          allCharacters={allCharacters} onSelectCharacter={setSelectedCharId}
          registrationScopeByTournamentId={{ [tournamentId]: tournament?.registration_scope }}/>}

        {/* BEST8 TAB */}
        {activeTab === "best8" && (
          <div className="space-y-8 animate-in fade-in zoom-in-95 duration-300">
            <div className="text-center mb-6">
               <h2 className="text-2xl font-black text-content flex items-center justify-center space-x-3">
                 <Trophy className="text-warning" size={28} />
                 <span>{t("dashboard.best8Compositions")}</span>
               </h2>
               <p className="text-quiet mt-2 text-sm italic">{t('dashboard.tapTeamHint')}</p>
            </div>

              {/* 画面幅に合わせてPCは2列、スマホは1列で表示 */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {displayBest8Data.map((data, idx) => (
                  <Fragment key={`${data.registration_phase}:${data.player.id || idx}`}>
                  {tournament?.deck_registration_phases && (idx===0 || displayBest8Data[idx-1].registration_phase!==data.registration_phase) && <h3 className="col-span-full mt-6 text-xl font-black text-info-bright">{t(`arenaPhases.${data.registration_phase}`)}</h3>}
                  <section className="rounded-2xl bg-surface-raised/50 p-3 ring-1 ring-tint/10 sm:p-4">
                    <div className="mb-3 flex items-center justify-between gap-3 border-b border-tint/5 pb-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="shrink-0 text-xs font-bold text-quiet">#{idx + 1}</span>
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface ring-1 ring-tint/20">
                          {data.player.icon_url ? (
                            <img src={data.player.icon_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <UserIcon size={20} className="text-quiet" />
                          )}
                        </div>
                        <div className="min-w-0"><span className="block truncate text-sm font-black text-heading sm:text-base">{privateNames.name(data.player)}</span><TeamRegistrationUsage team={data}/></div>
                      </div>
                      <span className={`shrink-0 rounded-full px-3 py-1 text-[10px] font-black ring-1 ${
                        data.result === "優勝" ? "bg-amber-500/20 text-warning ring-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.2)]" :
                        data.result === "準優勝" ? "bg-subtle/20 text-muted ring-subtle/30" :
                        data.result === "ベスト4" ? "bg-orange-500/20 text-orange ring-orange-500/30" :
                        "bg-surface-raised text-quiet ring-tint/5"
                      }`}>
                        {data.result}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {[1, 2, 3, 4, 5].map(teamNum => {
                        const deck = data.decks.find((d: any) => d.team_number === teamNum);
                        return (
                          <div
                            key={teamNum}
                            onClick={deck ? () => handleTeamClick(deck.canonical_id, {...deck, registration_phase:data.registration_phase}) : undefined}
                            className={`flex min-w-0 items-center gap-2 rounded-xl px-2 py-2 ring-1 ${
                              deck
                                ? "cursor-pointer bg-surface/50 ring-tint/5 transition-colors hover:bg-surface-raised/80 hover:ring-indigo-500/30"
                                : "bg-surface/20 text-muted ring-tint/[0.03]"
                            }`}
                          >
                            <span className="w-12 shrink-0 text-[10px] font-black text-subtle">TEAM {teamNum}</span>
                            <div className="min-w-0 flex-1 overflow-x-auto py-1">
                              {deck ? (
                                <SharedTeamDisplay
                                  charIds={deck.character_ids}
                                  allCharacters={allCharacters}
                                  collectionLevels={deck.collection_levels}
                                  onCharacterClick={setSelectedCharId}
                                />
                              ) : (
                                <span className="text-xs italic">{t('common.unregistered')}</span>
                              )}
                            </div>
                            {deck && (
                              <div className="ml-auto flex w-20 shrink-0 flex-col items-end border-l border-tint/10 pl-2 text-right">
                                <div className="flex items-center gap-1.5 whitespace-nowrap text-[10px] font-bold">
                                  <span className="text-success">{deck.wins}勝</span>
                                  <span className="text-quiet">{deck.losses}敗</span>
                                </div>
                                <span className={`mt-0.5 text-sm font-black ${
                                  deck.win_rate >= 50 ? "text-success" : "text-orange"
                                }`}>
                                  {formatWinRate(deck.win_rate)}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section></Fragment>
                ))}
              </div>

              {false && (<>
              {/* 旧レイアウト（移行確認後に削除予定） */}
              <div className="hidden overflow-x-auto rounded-2xl ring-1 ring-tint/10 shadow-2xl bg-surface/50">
                <table className="w-full text-left border-collapse min-w-[1200px]">
                  <thead>
                    <tr className="bg-surface-raised/80 text-subtle text-[10px] uppercase tracking-wider border-b border-tint/10">
                      <th className="p-4 font-black text-center w-24">項目</th>
                      {displayBest8Data.map((data, idx) => (
                        <th key={idx} className="p-4 font-black text-center border-l border-tint/5">
                          Player {idx + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-tint/5">
                    {/* Player Name Row */}
                    <tr className="bg-blue-500/5">
                      <td className="p-4 font-bold text-subtle text-center bg-surface-raised/30">名前</td>
                      {displayBest8Data.map((data, idx) => (
                        <td key={idx} className="p-4 text-center border-l border-tint/5">
                          <div className="flex flex-col items-center space-y-2">
                            <div className="w-10 h-10 rounded-full bg-surface ring-1 ring-tint/20 overflow-hidden flex items-center justify-center">
                              {data.player.icon_url ? (
                                <img src={data.player.icon_url} alt="Icon" className="w-full h-full object-cover" />
                              ) : (
                                <UserIcon size={20} className="text-quiet" />
                              )}
                            </div>
                            <span className="font-black text-heading text-sm whitespace-nowrap">{privateNames.name(data.player)}</span>
                          </div>
                        </td>
                      ))}
                    </tr>
                    
                    {/* Result Row */}
                    <tr className="bg-surface-raised/20">
                      <td className="p-4 font-bold text-subtle text-center bg-surface-raised/30">成績</td>
                      {displayBest8Data.map((data, idx) => (
                        <td key={idx} className="p-4 text-center border-l border-tint/5">
                          <div className={`px-3 py-1 rounded-full text-[10px] font-black inline-block ring-1 ${
                            data.result === "優勝" ? "bg-amber-500/20 text-warning ring-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.2)]" :
                            data.result === "準優勝" ? "bg-subtle/20 text-muted ring-subtle/30" :
                            data.result === "ベスト4" ? "bg-orange-500/20 text-orange ring-orange-500/30" :
                            "bg-surface-raised text-quiet ring-tint/5"
                          }`}>
                            {data.result}
                          </div>
                        </td>
                      ))}
                    </tr>
                    
                    {/* Deck Rows 1-5 */}
                    {[1, 2, 3, 4, 5].map(teamNum => (
                      <tr key={teamNum} className="hover:bg-tint/[0.02] transition-colors">
                        <td className="p-4 font-bold text-quiet text-center bg-surface-raised/30">
                          <div className="flex flex-col items-center">
                            <span className="text-[10px] uppercase tracking-tighter">Team</span>
                            <span className="text-lg font-black">{teamNum}</span>
                          </div>
                        </td>
                        {displayBest8Data.map((data, idx) => {
                          const deck = data.decks.find((d: any) => d.team_number === teamNum);
                          return (
                            <td key={idx} className="p-4 border-l border-tint/5 align-middle">
                              {deck ? (
                                <div 
                                  onClick={() => handleTeamClick(deck.canonical_id, {...deck, registration_phase:data.registration_phase})}
                                  className="hover:bg-surface-raised/50 p-2 rounded-xl transition-all cursor-pointer ring-1 ring-transparent hover:ring-indigo-500/30 hover:shadow-lg group flex justify-center"
                                >
                                  <SharedTeamDisplay
                                    charIds={deck.character_ids}
                                    allCharacters={allCharacters}
                                    collectionLevels={deck.collection_levels}
                                    onCharacterClick={setSelectedCharId}
                                  />
                                </div>
                              ) : (
                                <div className="flex items-center justify-center h-16 text-muted italic text-xs">
                                  未登録
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* スマホ表示: カード型 */}
              <div className="hidden space-y-4">
                {displayBest8Data.map((data, idx) => (
                  <div key={idx} className="bg-surface-raised/50 rounded-2xl ring-1 ring-tint/10 p-4 space-y-4">
                    <div className="flex items-center justify-between border-b border-tint/5 pb-3">
                      <div className="flex items-center space-x-3">
                        <span className="text-xs font-bold text-quiet">#{idx + 1}</span>
                        <div className="w-10 h-10 rounded-full bg-surface ring-1 ring-tint/20 overflow-hidden flex items-center justify-center shrink-0">
                          {data.player.icon_url ? (
                            <img src={data.player.icon_url} alt="Icon" className="w-full h-full object-cover" />
                          ) : (
                            <UserIcon size={20} className="text-quiet" />
                          )}
                        </div>
                        <span className="font-black text-heading text-base">{privateNames.name(data.player)}</span>
                      </div>
                      <div className={`px-3 py-1 rounded-full text-xs font-black inline-block ring-1 ${
                        data.result === "優勝" ? "bg-amber-500/20 text-warning ring-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.2)]" :
                        data.result === "準優勝" ? "bg-subtle/20 text-muted ring-subtle/30" :
                        data.result === "ベスト4" ? "bg-orange-500/20 text-orange ring-orange-500/30" :
                        "bg-surface-raised text-quiet ring-tint/5"
                      }`}>
                        {data.result}
                      </div>
                    </div>

                    <div className="space-y-3">
                      {[1, 2, 3, 4, 5].map(teamNum => {
                        const deck = data.decks.find((d: any) => d.team_number === teamNum);
                        if (!deck) return null;
                        return (
                          <div
                            key={teamNum}
                            onClick={() => handleTeamClick(deck.canonical_id, {...deck, registration_phase:data.registration_phase})}
                            className="bg-surface/50 hover:bg-surface-raised/80 p-3 rounded-xl transition-all cursor-pointer ring-1 ring-tint/5 flex items-center justify-between gap-2"
                          >
                            <span className="text-xs font-black text-subtle shrink-0 w-16">Team {teamNum}</span>
                            <div className="flex justify-center overflow-x-auto py-1">
                              <SharedTeamDisplay
                                charIds={deck.character_ids}
                                allCharacters={allCharacters}
                                collectionLevels={deck.collection_levels}
                                onCharacterClick={setSelectedCharId}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              </>)}
            </div>
        )}

        {/* SEARCH TAB */}
        {activeTab === "search" && builderSearch !== null && <BuilderTeamSearch scope={{ tournamentId: Number(id), tournamentIds: [Number(id)] }} formal={Boolean(tournament?.deck_registration_phases)}
          allCharacters={allCharacters} selectedTeam={selectedTeam} onTeamClick={handleTeamClick}
          request={builderSearch} searchCandidates={searchCandidates} onBack={backToBuilder}/>}
        {activeTab === "search" && builderSearch === null && <TeamSearchPanel scope={{ tournamentId: Number(id), tournamentIds: [Number(id)] }} formal={Boolean(tournament?.deck_registration_phases)}
          allCharacters={allCharacters} selectedTeam={selectedTeam} onTeamClick={handleTeamClick}
          filters={searchFilters} analysisKey={analysisKey} searchCandidates={searchCandidates}
          includedCharacterIds={includedCharacterIds} excludedCharacterIds={excludedCharacterIds}
          onSelectionChange={(included, excluded) => {
            setIncludedCharacterIds(included);
            setExcludedCharacterIds(excluded);
          }}/>}

        </>}
      </div>

      {/* Character Details Modal */}
      {selectedCharId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-scrim/80 backdrop-blur-sm"
          onClick={() => setSelectedCharId(null)}
        >
          <div
            className="bg-surface ring-1 ring-tint/10 rounded-3xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl relative"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-50 flex justify-end p-4 -mb-14 pointer-events-none">
              <button
                onClick={() => setSelectedCharId(null)}
                className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-surface/90 text-muted ring-1 ring-tint/20 shadow-xl backdrop-blur hover:bg-surface-raised hover:text-heading transition-all"
                aria-label={t('common.close')}
              >
                <X size={20} />
              </button>
            </div>
            {(() => {
              const c = allCharacters.find(x => x.id === selectedCharId);
              if (!c) return null;
              
              const usageData = stats?.character_usage?.find((x:any) => x.id === selectedCharId);
              const usageCount = usageData?.count || 0;
              const winRate = usageData?.win_rate ?? null;
              const charWins = usageData?.win_count || 0;
              const totalMatches = usageData?.total_matches || 0;
              const charLosses = totalMatches - charWins;
              const relatedTeams = stats?.team_usage?.filter((t:any) => t.character_ids.includes(selectedCharId)) || [];

              const synergyCounts: Record<number, number> = {};
              relatedTeams.forEach((t: any) => {
                t.character_ids.forEach((cid: number) => {
                  if (cid !== selectedCharId) {
                    synergyCounts[cid] = (synergyCounts[cid] || 0) + t.count;
                  }
                });
              });

              const synergisticChars = Object.entries(synergyCounts)
                .map(([idStr, count]) => {
                  const ch = allCharacters.find(x => x.id === Number(idStr));
                  return { ...ch, synergyCount: count as number };
                })
                .filter(ch => ch.id)
                .sort((a: any, b: any) => b.synergyCount - a.synergyCount);

              const burst1Chars = synergisticChars.filter((ch: any) => ch.burst_phase === "1");
              const burst2Chars = synergisticChars.filter((ch: any) => ch.burst_phase === "2");
              const burst3Chars = synergisticChars.filter((ch: any) => ch.burst_phase === "3");

              return (
                <div className="p-6 sm:p-8 space-y-8 animate-in fade-in zoom-in-95 duration-200">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pr-12 sm:pr-14">
                    <div className="flex items-center space-x-4 sm:space-x-6">
                      <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-surface-raised ring-2 ring-blue-500 overflow-hidden shadow-xl flex items-center justify-center shrink-0">
                        {getCharIconUrl(c) ? (
                          <img src={getCharIconUrl(c)} loading="lazy" decoding="async" alt={c.name} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-2xl text-quiet font-black">{c.name.slice(0,3)}</span>
                        )}
                      </div>
                      <div>
                        <h2 className="text-2xl sm:text-3xl font-black text-heading mb-2">{c.name}</h2>
                        <span className="px-3 py-1 bg-surface-raised text-muted font-bold rounded-lg ring-1 ring-tint/10 text-xs sm:text-sm">
                          {t('character.rarity', { rarity: c.rarity || t('common.unknown') })}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center self-start sm:self-auto">
                      <Link
                        href={`/tournament/${id}/dashboard/character/${selectedCharId}?registration_phase=${registrationPhase}`}
                        className="flex items-center space-x-1.5 px-4 py-2 bg-blue-500/10 hover:bg-blue-500/20 text-info rounded-xl text-sm font-bold ring-1 ring-blue-500/30 transition-all whitespace-nowrap"
                        onClick={() => setSelectedCharId(null)}
                      >
                        <span>📄</span>
                        <span>{t('action.viewFullDetails')}</span>
                      </Link>
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-blue-500/10 p-6 rounded-2xl ring-1 ring-blue-500/20 flex flex-col items-center justify-center">
                      <p className="text-info text-sm font-bold mb-1">{t('stats.tournamentPicks')}</p>
                      <p className="text-3xl font-black text-info">{t('stats.countTimes', { count: usageCount })}</p>
                    </div>
                    <div className="bg-emerald-500/10 p-6 rounded-2xl ring-1 ring-emerald-500/20 flex flex-col items-center justify-center">
                      <p className="text-success text-sm font-bold mb-1">{t('stats.nonMirrorWinRate')}</p>
                      <p className="text-3xl font-black text-success">{formatWinRate(winRate)}</p>
                      <p className="text-xs text-success mt-1">{t('stats.winsLosses', { wins: charWins, losses: charLosses })}</p>
                    </div>
                  </div>

                  {/* 編成順（配置ポジション分析） */}
                  {usageData?.position_stats && (
                    <div className="space-y-3">
                      <h3 className="font-bold text-heading flex items-center space-x-2">
                        <span className="text-lg">📊</span>
                        <span>{t('character.positionTrend')}</span>
                      </h3>
                      <div className="bg-surface-raised/50 rounded-xl ring-1 ring-tint/10 overflow-x-auto">
                        <table className="w-full text-center">
                          <thead>
                            <tr className="border-b border-tint/10">
                              {[1,2,3,4,5].map(p => (
                                <th key={p} className="py-3 px-2 text-subtle font-black text-lg">{p}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {/* 配置回数（割合） */}
                            <tr className="border-b border-tint/5">
                              {usageData.position_stats.map((ps: any) => (
                                <td key={ps.position} className="py-3 px-2">
                                  <span className="text-heading font-bold text-lg">{ps.count}</span>
                                  <span className="text-quiet text-xs ml-0.5">{t('unit.times')}</span>
                                  <br />
                                  <span className="text-subtle text-xs">({ps.pct}%)</span>
                                </td>
                              ))}
                            </tr>
                            {/* ポジション別勝率 */}
                            <tr>
                              {usageData.position_stats.map((ps: any) => (
                                <td key={ps.position} className="py-3 px-2">
                                  {ps.total > 0 && ps.win_rate != null ? (
                                    <>
                                      <span className={`font-black text-lg ${ps.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                                        {ps.win_rate}%
                                      </span>
                                      <br />
                                      <span className="text-quiet text-[10px]">{ps.wins}W {ps.total - ps.wins}L</span>
                                    </>
                                  ) : (
                                    <span className="text-quiet text-xs">-</span>
                                  )}
                                </td>
                              ))}
                            </tr>
                          </tbody>
                        </table>
                        <div className="px-4 py-2 bg-surface/50 border-t border-tint/5 flex justify-between text-[10px] text-quiet">
                          <span>{t('character.positionLegendTop')}</span>
                          <span>{t('character.positionLegendBottom')}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 編成の配置傾向 */}
                  {usageData?.team_position_stats && (
                    <div className="space-y-3">
                      <h3 className="font-bold text-heading flex items-center space-x-2">
                        <span className="text-lg">📊</span>
                        <span>{t('character.teamPositionTrend')}</span>
                      </h3>
                      <div className="bg-surface-raised/50 rounded-xl ring-1 ring-tint/10 overflow-x-auto">
                        <table className="w-full text-center">
                          <thead>
                            <tr className="border-b border-tint/10 bg-surface/50">
                              <th className="py-2 px-2 text-subtle font-bold text-xs">{t('team.position')}</th>
                              <th className="py-2 px-2 text-subtle font-bold text-xs">{t('stats.usageCount')}</th>
                              <th className="py-2 px-2 text-subtle font-bold text-xs">{t('stats.winRate')}</th>
                              <th className="py-2 px-2 text-subtle font-bold text-xs">{t('teamMeaning.commanderResults')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {[1, 2, 3, 4, 5].map(pos => {
                              const ps = usageData.team_position_stats.find((p:any) => p.position === pos) || { count: 0, pct: 0, wins: 0, total: 0, win_rate: null, best_result: null };
                              return (
                                <tr key={pos} className="border-b border-tint/5 last:border-0 hover:bg-tint/5 transition-colors">
                                  <td className="py-2 px-2 text-heading font-bold text-sm">{t('team.positionValue', { position: pos })}</td>
                                  <td className="py-2 px-2">
                                    <span className="text-heading font-bold text-sm">{ps.count}</span>
                                    <span className="text-quiet text-[10px] ml-0.5">{t('unit.people')}</span>
                                    <br />
                                    <span className="text-subtle text-[10px]">({ps.pct}%)</span>
                                  </td>
                                  <td className="py-2 px-2">
                                    {ps.total > 0 && ps.win_rate != null ? (
                                      <>
                                        <span className={`font-bold text-sm ${ps.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                                          {ps.win_rate}%
                                        </span>
                                        <br />
                                        <span className="text-quiet text-[10px]">{ps.wins}W {ps.total - ps.wins}L</span>
                                      </>
                                    ) : (
                                      <span className="text-subtle text-xs">{t('stats.noMatches')}</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-2">
                                    {<CommanderResultBadge team={ps}/>}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* よく一緒に編成されるキャラクター */}
                  <div className="space-y-3">
                    <h3 className="font-bold text-heading flex items-center space-x-2">
                      <Users size={18} className="text-subtle" />
                      <span>{t('character.synergy')}</span>
                    </h3>
                    <div className="bg-surface-raised/50 rounded-xl ring-1 ring-tint/10 overflow-hidden divide-y divide-tint/5">
                      {/* Burst 1 */}
                      <div className="flex flex-col md:flex-row">
                        <div className="md:w-24 bg-surface-raised/80 p-3 flex items-center justify-center shrink-0 border-b md:border-b-0 md:border-r border-tint/5">
                          <span className="font-bold text-muted text-xs">BURST 1</span>
                        </div>
                        <div className="p-3 flex flex-wrap gap-2 flex-1">
                          {burst1Chars.map((ch: any) => (
                            <div key={ch.id} className="flex flex-col items-center space-y-1 p-1 rounded-lg hover:bg-surface-hover/50 transition-colors">
                              <div className="w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 overflow-hidden flex items-center justify-center">
                                {getCharIconUrl(ch) ? (
                                  <img src={getCharIconUrl(ch)} loading="lazy" decoding="async" alt={ch.name} className="w-full h-full object-cover" />
                                ) : (
                                  <span className="text-[9px] text-quiet font-bold">{ch.name?.slice(0, 3)}</span>
                                )}
                              </div>
                              <span className="text-[9px] text-muted w-12 truncate text-center" title={ch.name}>{ch.name}</span>
                              <span className="text-[9px] text-success font-bold bg-emerald-400/10 px-1 rounded-full">
                                {t('stats.countTimes', { count: ch.synergyCount })} ({usageCount > 0 ? Math.round((ch.synergyCount / usageCount) * 100) : 0}%)
                              </span>
                            </div>
                          ))}
                          {burst1Chars.length === 0 && <span className="text-quiet text-xs p-2">{t('character.noMatch')}</span>}
                        </div>
                      </div>
                      {/* Burst 2 */}
                      <div className="flex flex-col md:flex-row">
                        <div className="md:w-24 bg-surface-raised/80 p-3 flex items-center justify-center shrink-0 border-b md:border-b-0 md:border-r border-tint/5">
                          <span className="font-bold text-muted text-xs">BURST 2</span>
                        </div>
                        <div className="p-3 flex flex-wrap gap-2 flex-1">
                          {burst2Chars.map((ch: any) => (
                            <div key={ch.id} className="flex flex-col items-center space-y-1 p-1 rounded-lg hover:bg-surface-hover/50 transition-colors">
                              <div className="w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 overflow-hidden flex items-center justify-center">
                                {getCharIconUrl(ch) ? (
                                  <img src={getCharIconUrl(ch)} loading="lazy" decoding="async" alt={ch.name} className="w-full h-full object-cover" />
                                ) : (
                                  <span className="text-[9px] text-quiet font-bold">{ch.name?.slice(0, 3)}</span>
                                )}
                              </div>
                              <span className="text-[9px] text-muted w-12 truncate text-center" title={ch.name}>{ch.name}</span>
                              <span className="text-[9px] text-success font-bold bg-emerald-400/10 px-1 rounded-full">
                                {t('stats.countTimes', { count: ch.synergyCount })} ({usageCount > 0 ? Math.round((ch.synergyCount / usageCount) * 100) : 0}%)
                              </span>
                            </div>
                          ))}
                          {burst2Chars.length === 0 && <span className="text-quiet text-xs p-2">{t('character.noMatch')}</span>}
                        </div>
                      </div>
                      {/* Burst 3 */}
                      <div className="flex flex-col md:flex-row">
                        <div className="md:w-24 bg-surface-raised/80 p-3 flex items-center justify-center shrink-0 border-r border-tint/5">
                          <span className="font-bold text-muted text-xs">BURST 3</span>
                        </div>
                        <div className="p-3 flex flex-wrap gap-2 flex-1">
                          {burst3Chars.map((ch: any) => (
                            <div key={ch.id} className="flex flex-col items-center space-y-1 p-1 rounded-lg hover:bg-surface-hover/50 transition-colors">
                              <div className="w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 overflow-hidden flex items-center justify-center">
                                {getCharIconUrl(ch) ? (
                                  <img src={getCharIconUrl(ch)} loading="lazy" decoding="async" alt={ch.name} className="w-full h-full object-cover" />
                                ) : (
                                  <span className="text-[9px] text-quiet font-bold">{ch.name?.slice(0, 3)}</span>
                                )}
                              </div>
                              <span className="text-[9px] text-muted w-12 truncate text-center" title={ch.name}>{ch.name}</span>
                              <span className="text-[9px] text-success font-bold bg-emerald-400/10 px-1 rounded-full">
                                {t('stats.countTimes', { count: ch.synergyCount })} ({usageCount > 0 ? Math.round((ch.synergyCount / usageCount) * 100) : 0}%)
                              </span>
                            </div>
                          ))}
                          {burst3Chars.length === 0 && <span className="text-quiet text-xs p-2">{t('character.noMatch')}</span>}
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  <div className="space-y-4">
                    <h3 className="font-bold text-heading flex items-center space-x-2">
                      <Users size={18} className="text-subtle" />
                      <span>{t('character.relatedTeams')}</span>
                    </h3>

                    <div className="space-y-3">
                      {[...relatedTeams].sort((a: any, b: any) => {
                        const resultScores: Record<string, number> = {
                          "優勝": 1, "準優勝": 2, "ベスト4": 4,
                          "ベスト8": 8, "ベスト16": 16, "ベスト32": 32, "ベスト64": 64
                        };
                        const sa = resultScores[a.best_result] ?? 999;
                        const sb = resultScores[b.best_result] ?? 999;
                        return sa !== sb ? sa - sb : b.win_rate - a.win_rate; // 成績が同じなら勝率順
                      }).map((team: any, idx: number) => {
                        const teamResultClass = tournamentResultClass(team.best_result);
                        return (
                          <div key={idx} onClick={() => handleTeamClick(team.canonical_id, team)} className="flex flex-col bg-surface-raised/50 hover:bg-surface-hover/60 cursor-pointer transition-colors p-4 rounded-xl ring-1 ring-tint/5 space-y-3">
                            {/* 編成アイコン行 */}
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                              <div><TeamDisplay charIds={team.character_ids} allCharacters={allCharacters} /><TeamRegistrationUsage team={team}/></div>
                              <div className="flex items-center space-x-2 shrink-0 ml-4">
                                <TeamBestResults team={team}/>
                                <span className="text-subtle font-bold bg-surface px-2 py-0.5 rounded-lg ring-1 ring-tint/10 text-xs">
                                  {t('stats.teamPick', { count: team.count })}
                                </span>
                              </div>
                            </div>
                            {/* 勝率・勝敗行 */}
                            {team.total_matches > 0 && (
                              <div className="flex items-center space-x-4 pt-2 border-t border-tint/5">
                                <div className="flex items-center space-x-2">
                                  <span className="text-[10px] text-quiet font-bold uppercase">{t('stats.winRate')}</span>
                                  <span className={`text-lg font-black ${team.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                                    {formatWinRate(team.win_rate)}
                                  </span>
                                </div>
                                <div className="h-4 w-px bg-tint/10"></div>
                                <div className="flex items-center space-x-2 text-xs font-bold">
                                  <span className="text-success">{t('stats.winsLosses', { wins: team.win_count, losses: team.total_matches - team.win_count })}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {relatedTeams.length === 0 && (
                        <p className="text-quiet text-sm text-center py-4">{t('common.noData')}</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </Container>
  );
}
