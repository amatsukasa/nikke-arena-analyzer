"use client";

import { tournamentResultClass } from "@/lib/tournamentResult";
import dynamicComponent from "next/dynamic";
import { BuilderTeamSearch, TeamSearchPanel, TeamWinRatePanel, useTeamSearchFilters, useTeamWinRateFilters } from "@/components/TeamAnalysisPanels";
import { BookmarkProvider, BookmarksPanel, BookmarksTab } from "@/components/TeamBookmarks";
import { detailsKey, type Lineup } from "@/lib/teamBookmarks";
import type { SquadSearch } from "@/lib/squadBuilder";
import SquadAutoBuilder from "@/components/SquadAutoBuilder";
import { BuilderTab } from "@/components/SquadBuilder";
import CompositionDetails from "@/components/CompositionDetails";
import TrendsRankings from "@/components/TrendsRankings";
import {useTeamSearchUsage} from "@/hooks/useTeamSearchUsage";
import { useTeamDetailsUrl } from "@/hooks/useTeamDetailsUrl";
import { TeamRegistrationUsage, RegistrationPhaseLabel, CompositionBestResult, TeamBestResults } from "@/components/TeamStatisticsMeaning";
import { ContentAds } from "@/components/ContentAds";
import { useState, useEffect, useMemo, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { ChevronDown, ChevronLeft, SlidersHorizontal, TrendingUp, Users, Swords, Search, X, Trophy, Globe } from "lucide-react";
import Link from "../components/LocalizedLink";
import SharedTeamDisplay from "../components/TeamDisplay";
import CharacterUsageByResultRanking from "../components/CharacterUsageByResultRanking";
import TeamAdoptionRanking from "../components/TeamAdoptionRanking";
import { useResetSynergyOnAnalysisChange } from "../components/SynergyCharacterPicker";
import { useAuth } from "../context/AuthContext";
import { getCharIconUrl } from "@/utils/charIcon";
import { useI18n } from "@/i18n/I18nProvider";
import { localizedTournamentResult } from "@/lib/tournamentResult";
import { isPlayServer } from "@/lib/seasonSummary";
import { readBrowserStorage, writeBrowserStorage } from "@/lib/browserStorage";
import { championshipSeasonKey, restoreTournamentSeason, selectedSeasonTournamentIds, tournamentSeasonKey, tournamentSeasons, type TournamentSummary } from "@/lib/tournaments";

const SERVER_LABELS: Record<string, string> = {
  KR: "server.kr",
  JP: "server.jp",
  GLOBAL: "server.global",
  NA: "server.na",
  SEA: "server.sea",
};

const SeasonSummary = dynamicComponent(() => import("@/components/articles/SeasonSummary"));

type DashboardTab = "builder" | "bookmarks" | "my_dashboard" | "overview" | "winrate" | "team_winrate" | "matchups" | "search" | "best8" | "summary";
const PUBLIC_TABS = new Set<DashboardTab>(["builder", "bookmarks", "team_winrate", "matchups", "search", "overview", "summary"]);

function PlayerAvatar({ url, seed }: { url?: string | null; seed: number }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="w-10 h-10 rounded-full bg-surface-raised flex items-center justify-center mb-2 font-black text-muted ring-1 ring-tint/10 group-hover:ring-amber-400 transition-colors shadow-lg overflow-hidden shrink-0">
      {url && !failed ? (
        <img
          src={url}
          alt=""
          className="w-full h-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        seed
      )}
    </div>
  );
}

function DashboardContent() {
  const { t } = useI18n();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();

  // URLクエリパラメータから初期タブ・編成を復元（キャラ詳細ページからの遷移用）
  const requestedTab = searchParams.get("tab") as DashboardTab | null;
  const summaryChampionship = requestedTab === "summary" ? Number(searchParams.get("championship")) : 0;
  const summaryServerParam = requestedTab === "summary" ? searchParams.get("play_server") : null;
  const linkedDetailsTitle = requestedTab === "matchups" ? Number(searchParams.get("summary_championship")) : 0;
  const linkedDetailsServer = searchParams.get("summary_server");
  const [useSummaryDetails, setUseSummaryDetails] = useState(Boolean(linkedDetailsTitle && isPlayServer(linkedDetailsServer)));
  const [registrationPhase, setRegistrationPhase] = useState(() => {
    const phase = searchParams.get("registration_phase");
    return phase && ["legacy", "league", "championship", "final"].includes(phase) ? phase : phase === "initial" ? "league" : "championship";
  });
  const previousRegistrationPhase = useRef(registrationPhase);
  useEffect(() => {
    if (previousRegistrationPhase.current === registrationPhase) return;
    previousRegistrationPhase.current = registrationPhase;
    setSelectedCharId(null);
  }, [registrationPhase]);

  const initialTab = requestedTab && PUBLIC_TABS.has(requestedTab)
    ? requestedTab
    : "team_winrate";
  const { initialTeam, initialSynergy, writeTeamDetailsUrl } = useTeamDetailsUrl();

  const [tournament, setTournament] = useState<any>(null);
  const [allCharacters, setAllCharacters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // 大会データとそのフィルタリング
  const [allTournaments, setAllTournaments] = useState<TournamentSummary[]>([]);
  const [filterServer, setFilterServer] = useState<string>("JP");
  const [filterSeasonKey, setFilterSeasonKey] = useState("");
  const [isAllTournamentsSelected, setIsAllTournamentsSelected] = useState<boolean>(true);
  const [selectedSpecificTournamentIds, setSelectedSpecificTournamentIds] = useState<number[]>([]);
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);

  // The public top page exposes only aggregate analysis tabs.
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab);

  // For matchups
  const [savedLineup, setSavedLineup] = useState<Lineup | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<string>(initialTeam || "");
  const [detailPhase, setDetailPhase] = useState(() => searchParams.get("detail_phase") ?? (requestedTab === "matchups" ? searchParams.get("registration_phase") : null) ?? "all");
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
  const winRateFilters = useTeamWinRateFilters(10);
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
  const [selectedCharacterDetail, setSelectedCharacterDetail] = useState<any>(null);
  const [selectedCharacterDetailLoading, setSelectedCharacterDetailLoading] = useState(false);

  // For My Dashboard Tab Search
  const [seedSearchQuery, setSeedSearchQuery] = useState<string>("");

  const handleTeamClick = (canonicalId: string, team?: any) => {
    if (!canonicalId) return;
    setSavedLineup(null);
    const phase = team?.registration_phase ?? "all";
    setUseSummaryDetails(false);
    setSelectedTeam(canonicalId);
    setDetailPhase(phase);
    setActiveTab("matchups");
    setSelectedCharId(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    writeTeamDetailsUrl(canonicalId, phase, includedCharacterIds, selectedTournamentIds);
  };

  // 分析対象のシード番号 (1-64)
  const [selectedSeed, setSelectedSeed] = useState<number>(1);
  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const seeds = Array.from({length: 64}, (_, i) => i + 1);

  useEffect(() => {
    const savedSeed = readBrowserStorage('nikke_dashboard_seed_cross');
    if (savedSeed) {
      setSelectedSeed(parseInt(savedSeed));
    }
    setIsFirstLoad(false);
  }, []);

  // 2. シードが変更されたら localStorage に保存
  useEffect(() => {
    if (!isFirstLoad) {
      writeBrowserStorage('nikke_dashboard_seed_cross', selectedSeed.toString());
    }
  }, [selectedSeed, isFirstLoad]);

  // 大会リストの初回取得と選択状態の初期化
  useEffect(() => {
    if (isFirstLoad) return;
    const fetchTournaments = async () => {
      try {
        const res = await fetch(`/api/tournaments?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) {
          setLoading(false);
          return;
        }
        const data: TournamentSummary[] = await res.json();
        if (!Array.isArray(data)) {
          setLoading(false);
          return;
        }
        setAllTournaments(data);

        if (data.length > 0) {
          const availableServers = new Set(data.map(t => t.play_server).filter(Boolean));

          const savedServer = readBrowserStorage('nikke_filter_server');
          const savedSeason = readBrowserStorage('nikke_filter_season');
          const savedIsAll = readBrowserStorage('nikke_filter_is_all');
          const savedSpecificIdsStr = readBrowserStorage('nikke_filter_specific_ids');

          const fallbackServer = availableServers.has("JP") ? "JP" : Array.from(availableServers)[0] as string | undefined;
          const requestedTitle = summaryChampionship || (useSummaryDetails ? linkedDetailsTitle : 0);
          const requestedServer = isPlayServer(summaryServerParam) ? summaryServerParam : null;
          const initialServer = requestedServer || (useSummaryDetails && linkedDetailsServer)
            || ((savedServer && availableServers.has(savedServer)) ? savedServer : (fallbackServer || ""));
          setFilterServer(initialServer);

          const serverTournaments = data.filter(t => t.play_server === initialServer);
          const latest = serverTournaments.length > 0 ? serverTournaments.reduce((current, tournament) => {
            const currentTime = new Date(current.date || current.created_at || 0).getTime();
            const tournamentTime = new Date(tournament.date || tournament.created_at || 0).getTime();
            return tournamentTime > currentTime ? tournament : current;
          }) : null;
          const seasons = tournamentSeasons(data, initialServer);
          const restored = restoreTournamentSeason(seasons, savedSeason, latest ? tournamentSeasonKey(latest) : "");
          setFilterSeasonKey(requestedTitle > 0 ? championshipSeasonKey(requestedTitle) : restored?.key ?? "");

          if (savedIsAll !== null) {
            setIsAllTournamentsSelected(savedIsAll === "true");
          }
          if (savedSpecificIdsStr) {
            try {
              const saved: unknown = JSON.parse(savedSpecificIdsStr);
              if (Array.isArray(saved)) setSelectedSpecificTournamentIds(saved.filter(Number.isSafeInteger));
            } catch (e) {}
          }
        } else {
          // 大会データが0件のとき、ローディングを終了する
          setLoading(false);
        }
      } catch (e) {
        console.error(e);
        // エラー時もローディングを終了する
      } finally {
        setLoading(false);
      }
    };
    fetchTournaments();
  }, [isFirstLoad, user?.game_start_date]);

  const seasonOptions = useMemo(() => tournamentSeasons(allTournaments, filterServer), [allTournaments, filterServer]);
  const selectedSeason = seasonOptions.find(season => season.key === filterSeasonKey);
  const linkedTitle = summaryChampionship || (useSummaryDetails ? linkedDetailsTitle : 0);
  const selectedChampionshipId = selectedSeason?.championshipId
    ?? (linkedTitle > 0 && filterSeasonKey === championshipSeasonKey(linkedTitle) ? linkedTitle : undefined);
  const seasonLabel = selectedSeason?.label ?? (selectedChampionshipId
    ? allTournaments.find(item => item.championship_id === selectedChampionshipId)?.championship_name || `#${selectedChampionshipId}`
    : "");
  const seasonTournaments = selectedSeason?.tournaments ?? [];
  const selectedTournamentIds = useMemo(
    () => selectedSeasonTournamentIds(selectedSeason, isAllTournamentsSelected ? null : selectedSpecificTournamentIds),
    [selectedSeason, isAllTournamentsSelected, selectedSpecificTournamentIds],
  );
  const summaryServer = isPlayServer(summaryServerParam) && !allTournaments.length ? summaryServerParam
    : isPlayServer(filterServer) ? filterServer : "JP";
  const hasFormal = seasonTournaments.some(item => item.deck_registration_phases);
  const changeRegistrationPhase = (phase:string) => {
    setRegistrationPhase(phase);
    const query = new URLSearchParams(searchParams.toString()); query.set("registration_phase",phase);
    router.replace(`/?${query.toString()}`,{scroll:false});
  };
  useEffect(()=>{
    if (!seasonTournaments.length) return;
    if (!hasFormal && registrationPhase !== "legacy") changeRegistrationPhase("legacy");
    else if (hasFormal && registrationPhase === "legacy") changeRegistrationPhase("championship");
  },[hasFormal,seasonTournaments.length]);
  const hasSelectedFormal = seasonTournaments.some(item=>selectedTournamentIds.includes(item.id) && Boolean(item.deck_registration_phases));
  const analysisKey = filterSeasonKey && selectedTournamentIds.length > 0
    ? [registrationPhase, filterServer, filterSeasonKey, [...selectedTournamentIds].sort((a, b) => a - b).join(",")].join("|")
    : null;
  useResetSynergyOnAnalysisChange(analysisKey, () => {
    setIncludedCharacterIds([]);
    setExcludedCharacterIds([]);
  });

  // フィルタ状態を localStorage に保存
  useEffect(() => {
    if (isFirstLoad || allTournaments.length === 0) return;
    writeBrowserStorage('nikke_filter_server', filterServer);
    writeBrowserStorage('nikke_filter_season', filterSeasonKey);
    writeBrowserStorage('nikke_filter_is_all', isAllTournamentsSelected.toString());
    writeBrowserStorage('nikke_filter_specific_ids', JSON.stringify(selectedSpecificTournamentIds));
  }, [filterServer, filterSeasonKey, isAllTournamentsSelected, selectedSpecificTournamentIds, allTournaments, isFirstLoad]);

  useEffect(() => {
    if (!selectedCharId || selectedTournamentIds.length === 0) {
      setSelectedCharacterDetail(null);
      return;
    }

    const controller = new AbortController();
    const fetchCharacterDetail = async () => {
      setSelectedCharacterDetailLoading(true);
      try {
        const res = await fetch("/api/dashboard/cross-tournament/character-detail", {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            character_id: selectedCharId,
            registration_phase: registrationPhase,
            tournament_ids: selectedTournamentIds,
            play_server: filterServer,
            championship_id: selectedChampionshipId,
          }),
        });

        if (!res.ok) {
          const text = await res.text();
          console.error("character detail API error", res.status, text.slice(0, 300));
          return;
        }

        const data = await res.json();
        if (!controller.signal.aborted) setSelectedCharacterDetail(data);
      } catch (e) {
        if (controller.signal.aborted) return;
        console.error("failed to fetch selected character detail", e);
      } finally {
        if (!controller.signal.aborted) setSelectedCharacterDetailLoading(false);
      }
    };

    fetchCharacterDetail();
    return () => controller.abort();
  }, [selectedCharId, selectedTournamentIds, filterServer, selectedChampionshipId, registrationPhase]);

  useEffect(() => {
    if (!selectedCharId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedCharId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCharId]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchCharacters = async () => {
      try {
        const charsRes = await fetch("/api/characters", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (charsRes.ok) setAllCharacters(await charsRes.json());
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error(error);
      }
    };
    void fetchCharacters();
    return () => controller.abort();
  }, []);

  const searchCandidates=useTeamSearchUsage(activeTab === "search", selectedTournamentIds, undefined, filterServer, selectedChampionshipId);

  if (loading) return (
    <div className="flex h-screen items-center justify-center">
      <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full" />
    </div>
  );

  if (allTournaments.length === 0 && activeTab === "summary" && summaryChampionship > 0) {
    return <main className="mx-auto max-w-5xl bg-surface-inset px-4 py-8"><SeasonSummary
      championshipId={summaryChampionship} server={summaryServer} characters={allCharacters} /></main>;
  }

  if (allTournaments.length === 0) {
    return (
      <div className="flex flex-col min-h-screen bg-surface-inset text-content font-sans">
        <main className="w-full flex-1 max-w-4xl mx-auto px-4 py-16 flex flex-col items-center justify-center text-center">
          <div className="w-24 h-24 rounded-3xl bg-surface border border-tint/10 flex items-center justify-center mb-8 shadow-2xl">
            <span className="text-4xl">📊</span>
          </div>
          <h1 className="text-3xl font-black mb-4 tracking-tight bg-gradient-to-r from-heading via-content-soft to-subtle bg-clip-text text-transparent">
            {t('empty.welcome')}
          </h1>
          <p className="text-subtle text-base max-w-md mb-8 leading-relaxed">
            {t('empty.noTournaments')}<br />
            {t('empty.registerHint')}
          </p>
          <a href="/tournaments/manage" className="px-6 py-3 bg-blue-600 hover:bg-action text-on-action rounded-xl font-bold transition-all shadow-xl shadow-blue-500/20">
            <span>{t('empty.registerAction')}</span>
          </a>
          <details className="mt-8 w-full min-w-0 text-left" open={activeTab === "bookmarks"}>
            <summary className="mb-4 cursor-pointer font-bold text-warning">{t("bookmarks.title")}</summary>
            <BookmarksPanel characters={allCharacters}/>
          </details>
          <details className="mt-6 w-full min-w-0 text-left" open={activeTab==="builder"}>
            <summary className="mb-3 cursor-pointer font-bold text-analysis-bright">Builder</summary>
            <SquadAutoBuilder characters={allCharacters} shared={searchParams.get("squad")} tournaments={[]} onBrowse={()=>setActiveTab("bookmarks")}/>
          </details>
        </main>
      </div>
    );
  }

  // Helper to render a team
  const TeamDisplay = ({ charIds, allCharacters: charsParam }: { charIds: number[], allCharacters?: any[] }) => {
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
              <div className="w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 group-hover:ring-blue-500 overflow-hidden flex items-center justify-center transition-all">
                {getCharIconUrl(c) ? (
                  <img src={getCharIconUrl(c)} loading="lazy" decoding="async" alt={c?.name || t('common.unknown')} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[10px] text-quiet font-bold leading-tight text-center">{c?.name?.slice(0, 3) || t('common.unknown')}</span>
                )}
              </div>
              <span className="text-[9px] text-subtle w-10 truncate text-center" title={c?.name || t('common.unknown')}>{c?.name || t('common.unknown')}</span>
            </div>
          );
        })}
      </div>
    );
  };

  const registrationScopeByTournamentId = Object.fromEntries(
    allTournaments.filter(item => selectedTournamentIds.includes(Number(item.id)) && item.deck_registration_phases)
      .map(item => [Number(item.id), item.registration_scope]),
  );

  const linkedIds = new Set((searchParams.get("tournaments") ?? "").split(",").map(Number));
  const linkedTournaments = useSummaryDetails ? allTournaments.filter(item =>
    linkedIds.has(item.id) && item.championship_id === linkedDetailsTitle && item.play_server === linkedDetailsServer,
  ) : [];
  const detailsIds = useSummaryDetails ? linkedTournaments.map(item => item.id) : selectedTournamentIds;
  const detailsFormal = useSummaryDetails ? linkedTournaments.some(item => item.deck_registration_phases) : hasSelectedFormal;
  const detailsScopes = useSummaryDetails ? Object.fromEntries(linkedTournaments
    .filter(item => item.deck_registration_phases).map(item => [item.id, item.registration_scope])) : registrationScopeByTournamentId;

  const playServers = Object.keys(SERVER_LABELS);
  const availableServers = new Set(allTournaments.map(t => t.play_server).filter(Boolean));
  const gameStartDates = Array.from(new Set(
    allTournaments.map(t => t.provider_game_start_date).filter(Boolean)
  )).sort() as string[];

  return (
    <main className={`p-3 sm:p-4 md:p-8 max-w-[1400px] mx-auto space-y-4 md:space-y-8 pb-24 overflow-x-hidden ${activeTab === "summary" ? "min-h-screen bg-surface-inset" : ""}`}>
      <h1 className="sr-only">{t('dashboard.title')}</h1>
      {selectedTournamentIds.length > 0 && (activeTab === "team_winrate" || activeTab === "summary" || activeTab === "overview") && <ContentAds />}



      <div className="flex flex-col xl:flex-row gap-4 xl:gap-8">
        {/* Sidebar for Filters */}
        <aside className="w-full xl:w-64 shrink-0 space-y-3 xl:space-y-6">
          <button
            type="button"
            onClick={() => setIsMobileFiltersOpen(open => !open)}
            className="flex min-h-14 w-full items-center gap-3 rounded-lg bg-surface/90 px-4 py-3 text-left ring-1 ring-tint/10 xl:hidden"
            aria-expanded={isMobileFiltersOpen}
            aria-controls="mobile-dashboard-filters"
          >
            <SlidersHorizontal className="h-5 w-5 shrink-0 text-info" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-content">{t('filter.title')}</span>
              <span className="block truncate text-xs text-subtle">
                {t('filter.analysisTarget', { server: SERVER_LABELS[filterServer] ? t(SERVER_LABELS[filterServer]) : filterServer, season: seasonLabel, tournaments: t(isAllTournamentsSelected ? 'filter.allTournaments' : 'filter.tournamentCount', { count: selectedTournamentIds.length }) })}
              </span>
            </span>
            <span className="shrink-0 rounded bg-blue-500/15 px-2 py-1 text-xs font-bold text-info-bright">
              {t('filter.tournamentCount', { count: selectedTournamentIds.length })}
            </span>
            <ChevronDown className={`h-5 w-5 shrink-0 text-subtle transition-transform ${isMobileFiltersOpen ? "rotate-180" : ""}`} />
          </button>

          <div
            id="mobile-dashboard-filters"
            className={`${isMobileFiltersOpen ? "block" : "hidden"} bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-4 sm:p-5 xl:p-6 rounded-lg sm:rounded-xl xl:rounded-3xl shadow-2xl xl:sticky xl:top-6 xl:block`}
          >
            <h3 className="hidden text-lg font-bold text-content mb-6 xl:flex items-center space-x-2">
              <Search size={18} className="text-info" />
              <span>{t('filter.title')}</span>
            </h3>


            <div className="grid grid-cols-1 gap-5 sm:grid-cols-3 xl:block xl:space-y-6">
              <div>
                <div className="text-xs font-bold text-subtle mb-3 uppercase tracking-wider">{t('filter.server')}</div>
                <select
                  value={filterServer}
                  onChange={(e) => {
                    const newServer = e.target.value;
                    if (newServer === filterServer) return;
                    setUseSummaryDetails(false);
                    setFilterServer(newServer);
                    const newServerSeasons = tournamentSeasons(allTournaments, newServer);
                    if (!newServerSeasons.some(season => season.key === filterSeasonKey)) {
                      setFilterSeasonKey(newServerSeasons[0]?.key ?? "");
                    }
                    setIsAllTournamentsSelected(true);
                    setSelectedSpecificTournamentIds([]);
                  }}
                  className="w-full bg-surface-raised text-content-soft text-sm rounded-lg border border-control-line px-3 py-2 outline-none focus:border-focus focus:ring-1 focus:ring-focus"
                >
                  {playServers.map(server => (
                    <option key={server} value={server} disabled={!availableServers.has(server)}>
                      {SERVER_LABELS[server] ? t(SERVER_LABELS[server]) : server}
                    </option>
                  ))}
                </select>
              </div>

              <div className="hidden h-px w-full bg-tint/10 xl:block"></div>

              <div>
                <div className="text-xs font-bold text-subtle mb-3 uppercase tracking-wider">{t('filter.season')}</div>
                <select
                  value={filterSeasonKey}
                  onChange={(e) => {
                    const newSeason = e.target.value;
                    if (newSeason === filterSeasonKey) return;
                    setUseSummaryDetails(false);
                    setFilterSeasonKey(newSeason);
                    setIsAllTournamentsSelected(true);
                    setSelectedSpecificTournamentIds([]);
                  }}
                  className="w-full bg-surface-raised text-content-soft text-sm rounded-lg border border-control-line px-3 py-2 outline-none focus:border-focus focus:ring-1 focus:ring-focus"
                >
                  {!selectedSeason && <option value={filterSeasonKey} disabled>{seasonLabel || "—"}</option>}
                  {seasonOptions.map(season => (
                    <option key={season.key} value={season.key}>
                      {season.label}{season.championshipId && seasonOptions.some(other => other.key !== season.key && other.label === season.label)
                        ? ` (#${season.championshipId})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="hidden h-px w-full bg-tint/10 xl:block"></div>

              <div>
                <div className="text-xs font-bold text-subtle mb-3 uppercase tracking-wider">{t('filter.tournaments')}</div>
                <div className="flex items-center space-x-4 mb-3 px-1">
                  <label className="flex items-center space-x-2 cursor-pointer group">
                    <input type="radio"
                      checked={isAllTournamentsSelected}
                      onChange={() => { setUseSummaryDetails(false); setIsAllTournamentsSelected(true); }}
                      className="w-4 h-4 text-info bg-surface-raised border-control-line focus:ring-focus"
                    />
                    <span className="text-sm font-medium text-muted group-hover:text-heading transition-colors">{t('common.all')}</span>
                  </label>
                  <label className="flex items-center space-x-2 cursor-pointer group">
                    <input type="radio"
                      checked={!isAllTournamentsSelected}
                      onChange={() => { setUseSummaryDetails(false); setIsAllTournamentsSelected(false); }}
                      className="w-4 h-4 text-info bg-surface-raised border-control-line focus:ring-focus"
                    />
                    <span className="text-sm font-medium text-muted group-hover:text-heading transition-colors">{t('filter.individual')}</span>
                  </label>
                </div>

                {!isAllTournamentsSelected && (
                  <div className="space-y-2.5 max-h-48 overflow-y-auto pr-2 custom-scrollbar mt-2 bg-surface-inset/30 p-2 rounded-lg ring-1 ring-tint/5">
                    {[...seasonTournaments]
                      .sort((a, b) => new Date(a.provider_game_start_date || 0).getTime() - new Date(b.provider_game_start_date || 0).getTime())
                      .map(tournament => (
                      <label key={tournament.id} className="flex items-center space-x-3 cursor-pointer group">
                        <input type="checkbox" checked={selectedSpecificTournamentIds.includes(tournament.id)}
                          onChange={(e) => {
                            setUseSummaryDetails(false);
                            if (e.target.checked) {
                              setSelectedSpecificTournamentIds([...selectedSpecificTournamentIds, tournament.id]);
                            } else {
                              setSelectedSpecificTournamentIds(selectedSpecificTournamentIds.filter(id => id !== tournament.id));
                            }
                          }}
                          className="w-4 h-4 rounded bg-surface-raised border-control-line text-success focus:ring-focus transition-colors cursor-pointer"
                        />
                        <span className="text-xs font-medium text-muted group-hover:text-heading transition-colors truncate">
                          {tournament.provider_game_start_date ? t('filter.startedAt', { date: tournament.provider_game_start_date }) : (tournament.name || t('filter.tournamentFallback', { id: tournament.id }))}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="hidden mt-8 p-4 rounded-xl bg-blue-500/10 ring-1 ring-blue-500/20 xl:block">
              <div className="text-xs text-info font-bold mb-1">{t('filter.targetTournamentCount')}</div>
              <div className="text-2xl font-black text-content">{selectedTournamentIds.length}</div>
            </div>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex-1 space-y-4 md:space-y-8 min-w-0">
          {/* Tabs */}
          <div className="sticky top-0 z-20 -mx-3 bg-surface-inset/95 px-3 py-2 backdrop-blur-xl sm:-mx-4 sm:px-4 md:static md:mx-0 md:bg-transparent md:p-0">
          <div className="flex snap-x snap-mandatory bg-surface/80 backdrop-blur-xl p-1 rounded-lg md:p-1.5 md:rounded-2xl ring-1 ring-tint/10 shadow-2xl overflow-x-auto hide-scrollbar">
            <button
              onClick={() => setActiveTab("summary")}
              aria-pressed={activeTab === "summary"}
              className="dashboard-tab control-focus flex snap-start items-center px-3 py-2.5 text-xs md:px-6 md:py-3 md:text-base rounded-md md:rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-sky-700"
            >
              <span>{t("articles.summary")}</span>
            </button>
            <button
              onClick={() => setActiveTab("team_winrate")}
              aria-pressed={activeTab === "team_winrate"}
              className="dashboard-tab control-focus flex snap-start items-center space-x-1.5 px-3 py-2.5 text-xs md:space-x-2 md:px-6 md:py-3 md:text-base rounded-md md:rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-pink-700"
            >
              <Users size={18} />
              <span>Win Rate</span>
            </button>
            <BookmarksTab active={activeTab === "bookmarks"} onClick={() => setActiveTab("bookmarks")}/>
            <BuilderTab active={activeTab === "builder"} onClick={backToBuilder}/>
            <button
              onClick={() => setActiveTab("matchups")}
              aria-pressed={activeTab === "matchups"}
              className="dashboard-tab control-focus flex snap-start items-center space-x-1.5 px-3 py-2.5 text-xs md:space-x-2 md:px-6 md:py-3 md:text-base rounded-md md:rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-purple-700"
            >
              <Swords size={18} />
              <span>Details</span>
            </button>

            <button
              onClick={() => { setBuilderSearch(null); setActiveTab("search"); }}
              aria-pressed={activeTab === "search"}
              className="dashboard-tab control-focus flex snap-start items-center space-x-1.5 px-3 py-2.5 text-xs md:space-x-2 md:px-6 md:py-3 md:text-base rounded-md md:rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-emerald-700"
            >
              <Search size={18} />
              <span>Team Search</span>
            </button>
            <button
              onClick={() => setActiveTab("overview")}
              aria-pressed={activeTab === "overview"}
              className="dashboard-tab control-focus flex snap-start items-center space-x-1.5 px-3 py-2.5 text-xs md:space-x-2 md:px-6 md:py-3 md:text-base rounded-md md:rounded-xl font-bold transition-all whitespace-nowrap aria-pressed:bg-blue-700"
            >
              <TrendingUp size={18} />
              <span>Trends</span>
            </button>
          </div>
          </div>

          {/* Content */}
          <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-3 sm:p-4 md:p-8 rounded-lg sm:rounded-xl md:rounded-3xl shadow-2xl min-h-[500px]">
        {activeTab === "summary" && (
          <SeasonSummary championshipId={selectedChampionshipId} server={summaryServer} characters={allCharacters} />
        )}

        {/* OVERVIEW TAB */}
        {activeTab === "overview" && <TrendsRankings formal={hasSelectedFormal} tournamentIds={selectedTournamentIds} allCharacters={allCharacters} onSelectCharacter={setSelectedCharId} onTeamClick={handleTeamClick}/>}

        {(activeTab === "builder" || builderSearch !== null) && <div hidden={activeTab !== "builder"}>
          <SquadAutoBuilder characters={allCharacters} tournaments={selectedTournamentIds}
            season={seasonLabel} shared={searchParams.get("squad")} onSearch={fromBuilder}
            onBrowse={()=>setActiveTab("team_winrate")}/>
        </div>}

        {activeTab === "bookmarks" && <BookmarksPanel characters={allCharacters} tournaments={selectedTournamentIds} onDetails={slots => {
          handleTeamClick(detailsKey(slots));
          setSavedLineup(slots);
        }}/>}

        {/* TEAM WINRATE TAB */}
        {activeTab === "team_winrate" && <TeamWinRatePanel scope={{ tournamentIds: selectedTournamentIds, playServer: filterServer, championshipId: selectedChampionshipId }} formal={hasSelectedFormal}
          allCharacters={allCharacters} selectedTeam={selectedTeam} onTeamClick={handleTeamClick} filters={winRateFilters}/>}

        {activeTab === "matchups" && <CompositionDetails savedLineup={savedLineup}
          tournamentIds={detailsIds} playServer={useSummaryDetails ? linkedDetailsServer : filterServer}
          championshipId={useSummaryDetails ? linkedDetailsTitle : selectedChampionshipId}
          formal={detailsFormal} legacyOnly={useSummaryDetails && detailPhase === "legacy"} phase={detailPhase} canonicalId={selectedTeam}
          onPhaseChange={setDetailPhase} onTeamChange={key => {
            setSavedLineup(null);
            setSelectedTeam(key);
            if (key) writeTeamDetailsUrl(key, detailPhase, includedCharacterIds, detailsIds);
          }}
          allCharacters={allCharacters} onSelectCharacter={setSelectedCharId}
          registrationScopeByTournamentId={detailsScopes}/>}

        {/* SEARCH TAB */}
        {activeTab === "search" && builderSearch !== null && <BuilderTeamSearch scope={{ tournamentIds: selectedTournamentIds, playServer: filterServer, championshipId: selectedChampionshipId }} formal={hasSelectedFormal}
          allCharacters={allCharacters} selectedTeam={selectedTeam} onTeamClick={handleTeamClick}
          request={builderSearch} searchCandidates={searchCandidates} onBack={backToBuilder}/>}
        {activeTab === "search" && builderSearch === null && <TeamSearchPanel scope={{ tournamentIds: selectedTournamentIds, playServer: filterServer, championshipId: selectedChampionshipId }} formal={hasSelectedFormal}
          allCharacters={allCharacters} selectedTeam={selectedTeam} onTeamClick={handleTeamClick}
          filters={searchFilters} analysisKey={analysisKey} searchCandidates={searchCandidates}
          includedCharacterIds={includedCharacterIds} excludedCharacterIds={excludedCharacterIds}
          onSelectionChange={(included, excluded) => {
            setIncludedCharacterIds(included);
            setExcludedCharacterIds(excluded);
          }}/>}
      </div>
    </div>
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
            {selectedCharacterDetailLoading ? (
              <div className="p-16 flex flex-col items-center justify-center space-y-4">
                <div className="animate-spin w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full" />
                <p className="text-subtle text-sm font-bold">{t('character.loadingDetails')}</p>
              </div>
            ) : (() => {
              const c = allCharacters.find(x => x.id === selectedCharId);
              if (!c) return null;

              const usageData = selectedCharacterDetail?.character_usage?.[0];
              const relatedTeams = (selectedCharacterDetail?.team_usage ?? []).map((t: any) => ({
                ...t,
                character_ids: t.character_ids || (t.characters || []).map((ch: any) => typeof ch === 'object' ? ch.id : ch)
              }));
              const usageCount = usageData?.count || 0;
              const winRate = usageData?.total_matches > 0 ? usageData.win_rate : null;
              const charWins = usageData?.win_count || 0;
              const totalMatches = usageData?.total_matches || 0;
              const charLosses = totalMatches - charWins;
              const hasPositionStats = Array.isArray(usageData?.position_stats) && usageData.position_stats.length > 0;
              const hasTeamPositionStats = Array.isArray(usageData?.team_position_stats) && usageData.team_position_stats.length > 0;

              const synergyCounts: Record<number, number> = {};
              relatedTeams.forEach((t: any) => {
                (t.character_ids || []).forEach((cid: number) => {
                  if (Number(cid) !== Number(selectedCharId)) {
                    synergyCounts[Number(cid)] = (synergyCounts[Number(cid)] || 0) + (t.count || 0);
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
                        href={`/character/${selectedCharId}?tournaments=${selectedTournamentIds.join(',')}&registration_phase=${registrationPhase}`}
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
                      <p className="text-3xl font-black text-success">{winRate == null ? t("stats.noMatchRecords") : `${winRate}%`}</p>
                      <p className="text-xs text-success mt-1">{t('stats.winsLosses', { wins: charWins, losses: charLosses })}</p>
                    </div>
                  </div>

                  {/* 編成順（配置ポジション分析） */}
                  {hasPositionStats && (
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
                  {hasTeamPositionStats && (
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
                              <th className="py-2 px-2 text-subtle font-bold text-xs">{t('teamMeaning.compositionBest')}</th>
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
                                    <span className="text-quiet text-[10px] ml-0.5">{t('team.people')}</span>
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
                                    {<CompositionBestResult team={ps}/>}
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
                                    {team.win_rate}%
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
    </main>
  );
}

// useSearchParams を使用するため Suspense でラップが必要（Next.js 15 要件）
export default function Dashboard() {
  const { t } = useI18n();
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-background flex items-center justify-center">
          <div className="text-center space-y-4">
            <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-subtle font-bold">{t('common.loading')}</p>
          </div>
        </main>
      }
    >
      <BookmarkProvider><DashboardContent /></BookmarkProvider>
    </Suspense>
  );
}
