"use client";
import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { useCommanderAvatars } from "@/hooks/useCommanderAvatars";
export const dynamic = 'force-dynamic';
import { useState, useRef, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ShieldAlert, Trophy, Swords, BarChart3 } from "lucide-react";
import Link from "../../../components/LocalizedLink";
import BulkDeckRegistrationLink from "../../../components/BulkDeckRegistration";
import BulkMatchRegistrationLink from "@/components/BulkMatchRegistrationLink";
import { BULK_MATCH_ENABLED } from "@/lib/bulkMatchTypes";
import BulkPlayerRegistration from "../../../components/BulkPlayerRegistration";
import ChampionTournamentRegistrationShell from "../../../components/ChampionTournamentRegistrationShell";
import DeckRegistrationEditor from "../../../components/DeckRegistrationEditor";
import DeckRegistrationViewport from "../../../components/DeckRegistrationViewport";
import DeckRegistrationViewer from "../../../components/DeckRegistrationViewer";
import { usePrivatePlayerNames } from "@/hooks/usePrivatePlayerNames";
import PrivatePlayerNameEditor from "@/components/PrivatePlayerNameEditor";
import PlayerIconEditor from "../../../components/PlayerIconEditor";
import { analyzeRegistrationDecks, registrationErrorMessage, saveRegistrationDecks } from "../../../lib/deckRegistrationApi";
import TournamentBracketViewport from "@/components/TournamentBracketViewport";
import TournamentPlayerPill from "../../../components/TournamentPlayerPill";
import MatchResultEditor from "../../../components/MatchResultEditor";
import { resultAction, type InvalidatedResults } from "@/lib/resultCorrection";
import { useAuth } from "../../../context/AuthContext";
import { apiErrorMessage, normalizeTournament, TournamentSummary } from "../../../lib/tournaments";
import { prepareAnalysisImage } from "../../../lib/deckImagePreparation";
import { hasCompleteRegistrationStructure, normalizeSavedRegistrationTeams, registrationSaveConfirmation, validateRegistrationTeams } from "../../../lib/deckRegistration";
import { full64MatchPayload, MatchEditorResult, normalizeFull64MatchAnalysis } from "../../../lib/matchRegistration";
import { usePlayerIconCropSettings } from "../../../hooks/usePlayerIconCropSettings";
import { useCharacterCatalog } from "../../../hooks/useCharacterCatalog";
import { playerIconUrl } from "../../../lib/playerIconUrl";
import { useI18n } from "@/i18n/I18nProvider";

export default function TournamentDetailRouter() {
  const { t } = useI18n();
  const params = useParams();
  const { user, isLoading: authLoading } = useAuth();
  const tournamentId = Number(params.id);
  const [tournament, setTournament] = useState<TournamentSummary | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!Number.isInteger(tournamentId) || tournamentId <= 0) {
      setLoadError(t('tournament.invalidId'));
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setTournament(null);
    setLoadError("");
    fetch(`/api/tournaments/${tournamentId}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(apiErrorMessage(data, t('tournament.loadError')));
        setTournament(normalizeTournament(data));
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Individual tournament access deliberately returns 404 for both a
        // missing tournament and an unauthorised viewer. Keep that boundary
        // opaque in the UI as well.
        setLoadError(t('tournament.unavailable'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [tournamentId]);

  if (loading || authLoading) {
    return <div className="loading-screen min-h-[50vh]"><div className="spinner" /><p>{t('tournament.loading')}</p></div>;
  }
  if (loadError || !tournament) {
    return <main className="mx-auto max-w-3xl p-6"><div role="alert" className="rounded-xl border border-danger bg-danger-surface/40 p-4 text-danger-bright">{loadError || t('tournament.notFound')}</div></main>;
  }
  const canBulkEdit = Boolean(user && (user.role === "admin" || user.id === tournament.created_by));
  if (tournament.registration_scope === "champion_8") {
    const canEdit = Boolean(user && (user.role === "admin" || user.id === tournament.created_by || user.email === tournament.creator_email));
    return (
      <ChampionTournamentRegistrationShell
        tournamentId={tournament.id}
        publicationStatus={tournament.publication_status}
        providerGameStartDate={tournament.provider_game_start_date}
        canEdit={canEdit}
        canBulkEdit={canBulkEdit}
        registrationPhases={Boolean(tournament.deck_registration_phases)}
        bulkReregistrationEnabled={tournament.bulk_deck_reregistration_enabled === true}
      />
    );
  }
  const canEdit = Boolean(user && (user.role === "admin" || user.id === tournament.created_by || user.email === tournament.creator_email));
  return <Full64TournamentDetail canEdit={canEdit} canBulkEdit={canBulkEdit} registrationPhases={Boolean(tournament.deck_registration_phases)}
    bulkReregistrationEnabled={tournament.bulk_deck_reregistration_enabled === true} published={tournament.publication_status === "published"} />;
}

function Full64TournamentDetail({ canEdit, canBulkEdit, registrationPhases, bulkReregistrationEnabled, published }: {
  canEdit: boolean; canBulkEdit: boolean; registrationPhases: boolean; bulkReregistrationEnabled: boolean; published: boolean;
}) {
  const { t } = useI18n();
  const search = useSearchParams();
  const params = useParams();
  const id = params.id;
  const router = useRouter();
  const formRef = useRef<HTMLDivElement>(null);
  const seedFieldRef = useRef<HTMLDivElement>(null);
  const [playerIconCropSettings, setPlayerIconCropSettings] = usePlayerIconCropSettings();
  const [playerIconRevision, setPlayerIconRevision] = useState(0);

  const [seed, setSeed] = useState(1);
  const [isUploading, setIsUploading] = useState(false);
  const { characters, refreshCharacters } = useCharacterCatalog<any>();
  const [selectedTeams, setSelectedTeams] = useState<any[]>([]);

  // 勝敗登録用state
  const [mode, setMode] = useState<"deck" | "match">("deck");
  const [attackerSeed, setAttackerSeed] = useState(1);
  const [defenderSeed, setDefenderSeed] = useState(2);
  const [matchStage, setMatchStage] = useState("Groups");
  const [full64MatchTeams,setFull64MatchTeams]=useState<{attacker:any[];defender:any[]}>({attacker:[],defender:[]});
  const [full64MatchDirty,setFull64MatchDirty]=useState(false);
  const [full64MatchError,setFull64MatchError]=useState("");

  // フォーム用プレイヤー情報
  const privateNames = usePrivatePlayerNames(Number(id));
  const [formPlayerIcon, setFormPlayerIcon] = useState("");
  const [formPlayerId, setFormPlayerId] = useState<{tournamentId:number; seed:number; id:number} | null>(null);
  const [registeredDecks, setRegisteredDecks] = useState<any[]>([]);
  const [isLoadingRegisteredDecks, setIsLoadingRegisteredDecks] = useState(false);
  const [deckScreen, setDeckScreen] = useState<"view" | "edit">("edit");
  const [deckDirty, setDeckDirty] = useState(false);

  const [isUploadingIcon, setIsUploadingIcon] = useState(false);

  // トーナメント表データ
  const [bracketData, setBracketData] = useState<any>(null);
  const requestedTab = search.get("tab") ?? "";
  const [activeTab, setActiveTab] = useState<number | "champion">(requestedTab === "champion" ? "champion" : /^[1-8]$/.test(requestedTab) ? Number(requestedTab) : 1);
  const phasePlayers = (bracketData?.groups || []).flatMap((group: any) => group.players || []);
  const phaseAttacker = phasePlayers.find((player: any) => player.seed === attackerSeed);
  const phaseDefender = phasePlayers.find((player: any) => player.seed === defenderSeed);
  const remaining = matchStage.toUpperCase() === "FINAL" ? 2 : Number(matchStage.match(/Best\s+(\d+)/i)?.[1]);
  const phaseMatch = registrationPhases ? bracketData?.phase_matches?.find((match: any) =>
    (!remaining || match.remaining === remaining) && match.participants.includes(phaseAttacker?.id) && match.participants.includes(phaseDefender?.id)
  ) : null;
  const phaseResult = phaseMatch ? { rounds: (phaseMatch.rounds.length ? phaseMatch.rounds : [null,null,null,null,null]).map((winner: number | null, index: number) => ({roundNumber:index+1,winner:winner == null ? null : winner === phaseAttacker?.id ? "left" as const : "right" as const})), issues: [] } : null;


  const [tournamentId, setTournamentId] = useState<number | null>(null);
  const avatars = useCommanderAvatars(canEdit ? tournamentId ?? undefined : undefined);

  useEffect(() => { if (search.get("tab") === "champion") setActiveTab("champion"); }, [search]);

  const fetchBracket = async () => {
    if (!tournamentId) return;
    const res = await fetch(`/api/tournaments/${tournamentId}/bracket`, {cache:"no-store"});
    const data = await res.json();
    setBracketData(data);
  };

  useEffect(() => {
    if (id) {
      setTournamentId(parseInt(id as string));
    }
  }, [id]);

  useEffect(() => {
    if (tournamentId) {
      fetchBracket();
    }
  }, [tournamentId]);

  const loadPlayerDetails = async (targetSeed = seed, iconRevisionOverride = playerIconRevision) => {
    if (!tournamentId) return;
    setIsLoadingRegisteredDecks(true);
    try {
      const response = await fetch(`/api/tournaments/${tournamentId}/players/${targetSeed}/details`);
      const data = await response.json();
      const iconUrl = data.player?.icon_url;
      setFormPlayerId(data.player?.id ? {tournamentId, seed: targetSeed, id: data.player.id} : null);
      setFormPlayerIcon(playerIconUrl(iconUrl, iconRevisionOverride) ?? "");
      const savedTeams = normalizeSavedRegistrationTeams(data);
      setRegisteredDecks(data.decks || []);
      setSelectedTeams(savedTeams);
      setDeckScreen(hasCompleteRegistrationStructure(savedTeams) ? "view" : "edit");
      setDeckDirty(false);
    } catch {
      setFormPlayerIcon(""); setFormPlayerId(null);
      setRegisteredDecks([]);
      setSelectedTeams([]);
      setDeckScreen("edit");
      setDeckDirty(false);
    } finally {
      setIsLoadingRegisteredDecks(false);
    }
  };

  // シード番号変更時に既存のプレイヤー情報と編成を取得
  useEffect(() => {
    if (mode === "deck" && tournamentId) {
      loadPlayerDetails(seed);
    }
  }, [seed, mode, tournamentId]);
  useEffect(()=>{if(mode!=="match"||!tournamentId)return;if(registrationPhases){
    const participants = phaseMatch?.rounds.length ? phaseMatch.result_participants : phaseMatch?.participants || [];
    const snapshots = phaseMatch?.rounds.length ? phaseMatch.result_teams : phaseMatch?.teams || [];
    setFull64MatchTeams({attacker:snapshots[participants.indexOf(phaseAttacker?.id)] || [],defender:snapshots[participants.indexOf(phaseDefender?.id)] || []});return;
  }const controller=new AbortController();Promise.all([attackerSeed,defenderSeed].map(async playerSeed=>{const response=await fetch(`/api/tournaments/${tournamentId}/players/${playerSeed}/details`,{cache:"no-store",signal:controller.signal});if(!response.ok)return [];return normalizeSavedRegistrationTeams(await response.json());})).then(([attacker,defender])=>setFull64MatchTeams({attacker,defender})).catch(error=>{if(!(error instanceof DOMException&&error.name==="AbortError"))setFull64MatchTeams({attacker:[],defender:[]});});return()=>controller.abort();},[mode,tournamentId,attackerSeed,defenderSeed,registrationPhases,bracketData,matchStage]);

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void fetchBracket().catch(()=>{}); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [tournamentId]);

  const seeds = Array.from({ length: 64 }, (_, i) => i + 1);

  const handlePlayerClick = (s: number) => {
    if (registrationPhases && activeTab === "champion") {
      if ((deckDirty || full64MatchDirty) && !window.confirm(t("arenaPhases.discard"))) return;
      const player = getPlayerBySeed(s);
      if (player?.id) router.push(`/tournament/${id}/registration/best8?player=${player.id}&returnTab=champion`);
      return;
    }
    if (mode==="match"&&full64MatchDirty&&!window.confirm("未保存の勝敗入力を破棄してPlayer登録へ移動しますか？")) return;
    setFull64MatchDirty(false);
    setMode("deck");
    setSeed(s);
    if (s === seed) void loadPlayerDetails(s);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const editFull64PlayerInfo = () => {
    setDeckScreen("edit");
    window.requestAnimationFrame(() => seedFieldRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const handlePairClick = (s1: number, s2: number, stage: string) => {
    if (mode==="match"&&full64MatchDirty&&!window.confirm("未保存の勝敗入力を破棄して別の試合へ移動しますか？")) return;
    setFull64MatchDirty(false);
    setFull64MatchError("");
    setMode("match");
    setAttackerSeed(s1);
    setDefenderSeed(s2);
    setMatchStage(stage);
    window.requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const analyzeFull64Teams = async (preparedImages: { file: File; preCropped: boolean }[]) => {
    if (!tournamentId) return;
    setIsUploading(true);
    try {
      setSelectedTeams(await analyzeRegistrationDecks({format:"full_64", tournamentId, seedNumber:seed}, preparedImages));
      setDeckScreen("edit");
      setDeckDirty(true);
    } finally {
      setIsUploading(false);
    }
  };

  const handleSave = async () => {
    if (published) { alert(t("arenaPhases.published")); return; }
    // The champion tab must never submit through the initial-registration API.
    if (registrationPhases && activeTab === "champion") return;
    const issues = validateRegistrationTeams(selectedTeams, new Set(characters.map(character => character.id)));
    if (issues.length) { alert(issues.join("\n")); return; }
    const names = new Map<number,string>(characters.map(character => [character.id, character.name]));
    if (!window.confirm(registrationSaveConfirmation(`Player ${seed}`, `シード${seed}`, selectedTeams, names, registeredDecks.length > 0))) return;

    if (!tournamentId) return;
    try {
      const data = await saveRegistrationDecks(`/api/tournaments/${tournamentId}/teams`, "POST", selectedTeams, {
        seed_number: seed, player_icon_url: null,
      }, fetch, t);
      {
        const catalogUpdated = await refreshCharacters();
        if (data.history_preserved) {
          alert(t("arenaPhases.savedVersion"));
        } else if (data.is_update) {
          alert(catalogUpdated ? "既存の編成データを上書きしました！（古いデータは自動削除済み）" : "編成は上書きされましたが、Character画像情報を更新できませんでした。再度Playerを開くかページを再読み込みしてください。");
        } else {
          alert(catalogUpdated ? "編成データを保存しました！" : "編成は保存されましたが、Character画像情報を更新できませんでした。再度Playerを開くかページを再読み込みしてください。");
        }
        if (registeredDecks.length > 0) {
          await loadPlayerDetails(seed);
          setDeckScreen("view");
          setDeckDirty(false);
        } else {
          setSeed(prev => prev < 64 ? prev + 1 : 1);
          window.requestAnimationFrame(() => seedFieldRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
        }
        fetchBracket();
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "エラーが発生しました。");
    }
  };

  const uploadFull64PlayerIcon = async (file: File) => {
    if (published) throw new Error(t("arenaPhases.published"));
    if (!tournamentId) throw new Error("大会IDが確定していません。");
    setIsUploadingIcon(true);
    try {
      const response = await avatars.sessionFetch(`/api/tournaments/${tournamentId}/players/${seed}`, {
        method: "POST", headers: {"Content-Type":"application/json"}, body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(registrationErrorMessage(data, "Player registration failed", t));
      avatars.assertActive();
      setFormPlayerId({tournamentId, seed, id:data.id});
      try { await avatars.save([{playerId: data.id, source: file}]); }
      catch { if (avatars.active()) alert(t("commanderAvatars.registrationSavedWarning")); }
      avatars.assertActive();
      await fetchBracket();

    } finally {
      setIsUploadingIcon(false);
    }
  };

  // ------------------
  // Bracket UI Components
  // ------------------

  // プレイヤーのアイコンURLを取得
  const playerIcons = (player: any) => {
    const fallbackIconUrl = playerIconUrl(player?.icon_url, playerIconRevision);
    return {iconUrl: avatars.resolve(player?.id, fallbackIconUrl), fallbackIconUrl};
  };
  const formPlayer = formPlayerId?.seed === seed && formPlayerId.tournamentId === tournamentId ? formPlayerId : null;
  const formServerIcon = formPlayer ? formPlayerIcon || null : null;
  const formIcon = avatars.resolve(formPlayer?.id, formServerIcon);

  const getPlayerBySeed = (seedNum: number) => {
    if (!bracketData || !bracketData.groups) return null;
    for (const group of bracketData.groups) {
      const p = group.players.find((p: any) => p && (p.original_seed === seedNum || p.seed === seedNum));
      if (p && p.id) return p;
    }
    return null;
  };

  const PlayerCard = ({ player, isWinner = false, align = "left", scale = 1 }: { player: any, isWinner?: boolean, align?: "left" | "right" | "center", scale?: number }) => {
    if (!player) return null;
    const icons = playerIcons(player);
    const isUnknown = !player.id && player.name === "未確定";
    const best8 = registrationPhases && activeTab === "champion";
    const node = best8 ? bracketData?.phase_matches?.find((match:any)=>match.remaining===8&&match.participants.includes(player.id)) : null;
    const participantIndex = node?.participants.indexOf(player.id) ?? -1;
    const registered = best8 ? participantIndex>=0 && hasCompleteRegistrationStructure(node.teams[participantIndex]||[]) : Boolean(player.has_deck);
    const registrationRequired = best8 && participantIndex>=0 && !registered && canEdit && !published;
    const phaseLabel = registrationPhases ? `${t(best8?"arenaPhases.championship":"arenaPhases.league")} · ` : "";
    return <TournamentPlayerPill name={privateNames.name({id:player.id,seed:player.original_seed||player.seed})} eyebrow={`SEED ${player.original_seed||player.seed}`} registrationLabel={registrationRequired?t("resultCorrection.deckRequired"):`${phaseLabel}${t(registered?"arenaPhases.complete":"arenaPhases.incomplete")}`} registrationRequired={registrationRequired} registered={registered} {...icons} align={align} scale={scale} winner={isWinner} selected={!best8&&mode==="deck"&&(player.original_seed||player.seed)===seed} disabled={isUnknown||(best8&&!node)} onClick={()=>handlePlayerClick(player.original_seed||player.seed)}/>;
  };

  const analyzeFull64Match = async (file: File): Promise<MatchEditorResult> => {
    if (!tournamentId) throw new Error("大会IDが確定していません。");
    setIsUploading(true);
    try {
      const body = new FormData(); body.append("tournament_id",String(tournamentId)); body.append("attacker_seed",String(attackerSeed)); body.append("defender_seed",String(defenderSeed)); body.append("stage",matchStage); body.append("image",file);
      const response = await fetch("/api/analyze/match_result",{method:"POST",body}); const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data?.detail||"解析エラーが発生しました。");
      return normalizeFull64MatchAnalysis(data);
    } finally { setIsUploading(false); }
  };

  const saveFull64Match = async (result: MatchEditorResult, invalidatedResults: InvalidatedResults) => {
    if (!tournamentId) return;
    setFull64MatchError("");
    const payload=full64MatchPayload(result,tournamentId,matchStage,attackerSeed,defenderSeed);
    try {
      const response=await fetch(`/api/tournaments/${tournamentId}/matches`,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...payload,...(registrationPhases ? {phase_context:{...phaseMatch,invalidated_results:invalidatedResults}} : {})})});
      if (!response.ok) {
        if (response.status===409 && registrationPhases) await fetchBracket();
        throw new Error(response.status===409 && registrationPhases?t("resultCorrection.stale"):"勝敗を保存できませんでした。");
      }
      await fetchBracket();
      window.alert("勝敗データを保存しました！");
      window.scrollTo({top:0,behavior:"smooth"});
    } catch (error) {
      setFull64MatchError(error instanceof Error ? error.message : "勝敗を保存できませんでした。");
      throw error;
    }
  };

  const MatchCard = ({ p1, p2, winner, label, slot, scale = 1, align = "left" }: { p1: any, p2: any, winner: any, label: string, slot:number, scale?: number, align?: "left" | "right" | "center" }) => {
    const pairKnown = Boolean(p1?.id && p2?.id);
    const cardRemaining = label.toUpperCase() === "FINAL" ? 2 : Number(label.match(/Best\s+(\d+)/i)?.[1]);
    const globalSlot=typeof activeTab==="number" ? (activeTab-1)*(cardRemaining/16)+slot : slot;
    const currentMatch = registrationPhases ? bracketData?.phase_matches?.find((match:any)=>match.key===`${cardRemaining}:${globalSlot}`) : null;
    const action=canEdit&&!published ? resultAction(currentMatch) : null;
    const canOpen = pairKnown && (registrationPhases ? currentMatch?.can_register === true : true);
    const isResolved = !!winner?.id;
    const finalRegistration = registrationPhases && activeTab === "champion" && cardRemaining === 2;
    const finalistButton = (player:any) => {
      const index=currentMatch?.participants.indexOf(player?.id)??-1;
      const complete=index>=0&&hasCompleteRegistrationStructure(currentMatch.teams[index]||[]);
      const registrationRequired=Boolean(player?.id && !complete && canEdit && !published);
      return <TournamentPlayerPill wide name={player?.id?privateNames.name({id:player.id,seed:player.original_seed||player.seed}):t("arenaPhases.pending")} eyebrow={t("arenaPhases.final")} registered={complete} registrationRequired={registrationRequired} registrationLabel={t(registrationRequired?"resultCorrection.deckRequired":complete?"arenaPhases.complete":"arenaPhases.incomplete")} scale={.75} {...playerIcons(player)} disabled={!player?.id} onClick={()=>{if((deckDirty||full64MatchDirty)&&!window.confirm(t("arenaPhases.discard")))return;router.push(`/tournament/${id}/registration/final?player=${player.id}&returnTab=champion`);}}/>;
    };
    const {iconUrl, fallbackIconUrl} = playerIcons(winner);

    return (
      <div className="relative">
      {finalRegistration&&<div className="absolute bottom-full left-1/2 -translate-x-1/2 pb-8">{finalistButton(p1)}</div>}
      <div
        onClick={() => {
          if (canOpen) handlePairClick(p1.original_seed || p1.seed, p2.original_seed || p2.seed, label);
        }}
        role="button" aria-disabled={!canOpen} tabIndex={canOpen ? 0 : -1}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if(canOpen) handlePairClick(p1.original_seed||p1.seed,p2.original_seed||p2.seed,label); } }}
        className={`group relative z-30 flex items-center gap-2 p-1.5 rounded-full border transition-all backdrop-blur-md ${canOpen ? 'cursor-pointer' : action ? 'cursor-not-allowed' : 'cursor-not-allowed opacity-50'} ${action ? 'border-warning bg-warning-surface ring-2 ring-warning/50' : isResolved ? 'bg-surface/90 border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.3)]' : 'bg-surface/60 border-line border-dashed'} ${align === 'right' ? 'flex-row-reverse' : ''}`}
        style={{ transform: `scale(${scale})` }}
      >
        <div className={`relative w-10 h-10 rounded-full shrink-0 border-2 overflow-hidden flex items-center justify-center ${isResolved ? 'border-amber-400 bg-surface-raised' : 'border-line bg-surface'}`}>
          {isResolved ? (
            <CommanderAvatarImage src={iconUrl} fallback={fallbackIconUrl} alt="icon" className="w-full h-full object-cover" />
          ) : (
            <span className="text-[10px] font-black text-info italic">VS</span>
          )}
          {isResolved && (
            <div className="absolute -top-1 -right-1 bg-amber-500 text-slate-950 rounded-full p-0.5 shadow">
              <Trophy size={10} />
            </div>
          )}
        </div>

        <div className={`flex flex-col justify-center px-2 min-w-[80px] max-w-[100px] ${align === 'right' ? 'items-end text-right' : 'items-start text-left'}`}>
          <div className="text-[10px] text-subtle font-bold tracking-wider">{isResolved ? `SEED ${winner.seed}` : label}</div>
          <div className={`text-xs font-black truncate w-full ${isResolved ? 'text-warning' : 'text-quiet italic'}`}>{isResolved ? winner.name : "未確定"}</div>
          {action&&<span className="text-[10px] font-bold leading-tight text-warning-emphasis">{t(action)}</span>}
        </div>

        {canOpen && (
          <div className="absolute inset-0 flex items-center justify-center bg-blue-600/90 rounded-full opacity-0 group-hover:opacity-100 transition-all z-40">
            <span className="text-on-action text-[10px] font-black px-2 text-center leading-tight">{isResolved ? "結果を修正" : "勝敗を登録"}</span>
          </div>
        )}
      </div>
      {finalRegistration&&<div className="absolute top-full left-1/2 -translate-x-1/2 pt-6">{finalistButton(p2)}</div>}
      </div>
    );
  };

  const OrthogonalLine = ({ x1, y1, x2, y2, color = "var(--ui-bracket-path)" }: { x1: number, y1: number, x2: number, y2: number, color?: string }) => {
    const midX = x1 + (x2 - x1) * 0.5;
    const d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;

    return (
      <svg className="absolute inset-0 w-full h-full pointer-events-none z-10" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ overflow: 'visible' }}>
        <path d={d} fill="none" stroke={color} strokeWidth="0.3" strokeOpacity="0.6" strokeLinejoin="round" />
      </svg>
    );
  };

  const BracketTree = ({ bracket, isChampion = false }: { bracket: any, isChampion?: boolean }) => {
    const { players, qf_winners, sf_winners, winner } = bracket;
    const getP = (pid: number | null) => {
      if (!pid) return { id: null, name: "未確定", seed: "?" };
      return players.find((p: any) => p.id === pid) || { id: null, name: "未確定", seed: "?" };
    };

    const p1 = players[0]; const p2 = players[1];
    const p3 = players[2]; const p4 = players[3];
    const p5 = players[4]; const p6 = players[5];
    const p7 = players[6]; const p8 = players[7];

    const qw1 = getP(qf_winners[0]); const qw2 = getP(qf_winners[1]);
    const qw3 = getP(qf_winners[2]); const qw4 = getP(qf_winners[3]);
    const sw1 = getP(sf_winners[0]); const sw2 = getP(sf_winners[1]);
    const fw = getP(winner);

    const LX = 15; const MX = 32; const CX = 50; const RX = 85; const RMX = 68;
    const Y1 = 12; const Y2 = 28; const Y3 = 72; const Y4 = 88;
    const YM1 = 20; const YM2 = 80;
    const YS1 = isChampion&&registrationPhases?30:35; const YS2 = isChampion&&registrationPhases?70:65; const YF = 50;

    return (
      <TournamentBracketViewport>
      <div className={`relative w-full aspect-square mx-auto bg-surface-inset/50 rounded-3xl overflow-hidden border border-tint/5 p-4 shadow-inner ${isChampion&&registrationPhases?"min-h-[60rem]":""}`}>
        <div className="absolute inset-0 opacity-10 pointer-events-none flex items-center justify-center"><Trophy size={400} className="text-info blur-3xl" /></div>
        <div className="absolute top-2 left-1/2 -translate-x-1/2 text-center z-10 w-full">
          <div className="text-xs md:text-sm text-info font-bold tracking-widest">{isChampion ? "CHAMPION FINALS" : "GROUP QUALIFIERS"}</div>
          <div className="text-xl md:text-3xl font-black text-content uppercase tracking-widest">{isChampion ? "チャンピオン対抗戦" : "進級戦"}</div>
        </div>

        {/* --- Lines --- */}
        <OrthogonalLine x1={LX} y1={Y1} x2={MX} y2={YM1} />
        <OrthogonalLine x1={LX} y1={Y2} x2={MX} y2={YM1} />
        <OrthogonalLine x1={LX} y1={Y3} x2={MX} y2={YM2} />
        <OrthogonalLine x1={LX} y1={Y4} x2={MX} y2={YM2} />
        <OrthogonalLine x1={RX} y1={Y1} x2={RMX} y2={YM1} />
        <OrthogonalLine x1={RX} y1={Y2} x2={RMX} y2={YM1} />
        <OrthogonalLine x1={RX} y1={Y3} x2={RMX} y2={YM2} />
        <OrthogonalLine x1={RX} y1={Y4} x2={RMX} y2={YM2} />

        <OrthogonalLine x1={MX} y1={YM1} x2={CX} y2={YS1} />
        <OrthogonalLine x1={RMX} y1={YM1} x2={CX} y2={YS1} />
        <OrthogonalLine x1={MX} y1={YM2} x2={CX} y2={YS2} />
        <OrthogonalLine x1={RMX} y1={YM2} x2={CX} y2={YS2} />

        <OrthogonalLine x1={CX} y1={YS1} x2={CX} y2={YF} color="var(--ui-bracket-final)" />
        <OrthogonalLine x1={CX} y1={YS2} x2={CX} y2={YF} color="var(--ui-bracket-final)" />

        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${LX}%`, top: `${Y1}%` }}><PlayerCard player={p1} align="left" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${LX}%`, top: `${Y2}%` }}><PlayerCard player={p2} align="left" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${LX}%`, top: `${Y3}%` }}><PlayerCard player={p5} align="left" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${LX}%`, top: `${Y4}%` }}><PlayerCard player={p6} align="left" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${RX}%`, top: `${Y1}%` }}><PlayerCard player={p3} align="right" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${RX}%`, top: `${Y2}%` }}><PlayerCard player={p4} align="right" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${RX}%`, top: `${Y3}%` }}><PlayerCard player={p7} align="right" scale={0.75} /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-20" style={{ left: `${RX}%`, top: `${Y4}%` }}><PlayerCard player={p8} align="right" scale={0.75} /></div>

        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-30" style={{ left: `${MX}%`, top: `${YM1}%` }}><MatchCard slot={1} p1={p1} p2={p2} winner={qw1} label={isChampion ? "Best 8" : "Best 64"} scale={0.85} align="left" /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-30" style={{ left: `${RMX}%`, top: `${YM1}%` }}><MatchCard slot={2} p1={p3} p2={p4} winner={qw2} label={isChampion ? "Best 8" : "Best 64"} scale={0.85} align="right" /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-30" style={{ left: `${MX}%`, top: `${YM2}%` }}><MatchCard slot={3} p1={p5} p2={p6} winner={qw3} label={isChampion ? "Best 8" : "Best 64"} scale={0.85} align="left" /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-30" style={{ left: `${RMX}%`, top: `${YM2}%` }}><MatchCard slot={4} p1={p7} p2={p8} winner={qw4} label={isChampion ? "Best 8" : "Best 64"} scale={0.85} align="right" /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-30" style={{ left: `${CX}%`, top: `${YS1}%` }}><MatchCard slot={1} p1={qw1} p2={qw2} winner={sw1} label={isChampion ? "Best 4" : "Best 32"} scale={1.0} align="left" /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-30" style={{ left: `${CX}%`, top: `${YS2}%` }}><MatchCard slot={2} p1={qw3} p2={qw4} winner={sw2} label={isChampion ? "Best 4" : "Best 32"} scale={1.0} align="right" /></div>
        <div className="absolute -translate-x-1/2 -translate-y-1/2 z-40" style={{ left: `${CX}%`, top: `${YF}%` }}>
          <div className="relative group">
            <div className="absolute inset-0 bg-amber-500 blur-2xl opacity-40 rounded-full animate-pulse"></div>
            <MatchCard slot={1} p1={sw1} p2={sw2} winner={fw} label={isChampion ? "FINAL" : "Best 16"} scale={1.2} align="center" />
          </div>
        </div>
      </div>
      </TournamentBracketViewport>
    );
  };



  if (canEdit && avatars.ended) return <main role="alert" className="mx-auto max-w-3xl p-6">{t("commanderAvatars.sessionChanged")}</main>;
  return (
    <main className="p-4 md:p-8 max-w-7xl mx-auto space-y-8 pb-32">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center space-x-4">
          <Link href="/tournaments/manage" aria-label="大会一覧に戻る">
            <div className="p-2 bg-tint/5 hover:bg-tint/10 rounded-full transition-colors cursor-pointer">
              <ChevronLeft size={24} className="text-subtle" />
            </div>
          </Link>
          <h1 className="text-2xl md:text-3xl font-black text-content">トーナメント表</h1>
        </div>
        <div className="flex items-center space-x-3">
          <Link
            href={`/tournament/${id}/dashboard`}
            className="flex items-center space-x-2 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-on-action rounded-xl font-bold shadow-lg shadow-blue-500/20 transition-all text-sm ring-1 ring-tint/10"
          >
            <span>📊</span>
            <span>この大会の分析を見る（メンバー専用）</span>
          </Link>
        </div>
      </div>

      {canEdit && published && tournamentId && typeof activeTab === "number" && <BulkPlayerRegistration tournamentId={tournamentId} group={activeTab} published />}
      {canEdit && !published && tournamentId && typeof activeTab === "number" && (
        <div className="flex flex-wrap gap-2">
          <BulkPlayerRegistration tournamentId={tournamentId} group={activeTab} />
          {canBulkEdit && <BulkDeckRegistrationLink tournamentId={tournamentId} group={activeTab} />}
          {canBulkEdit && <BulkMatchRegistrationLink tournamentId={tournamentId} group={activeTab} stage={64}
            onClick={event=>{if ((deckDirty || full64MatchDirty) && !window.confirm(t("arenaPhases.discard"))) event.preventDefault();}} />}
        </div>
      )}
      {canBulkEdit && !published && (BULK_MATCH_ENABLED || (registrationPhases && bulkReregistrationEnabled)) && tournamentId && activeTab === "champion" && (
        <div className="flex flex-wrap gap-2">
          <BulkMatchRegistrationLink tournamentId={tournamentId} stage={8}
            onClick={event=>{if ((deckDirty || full64MatchDirty) && !window.confirm(t("arenaPhases.discard"))) event.preventDefault();}} />
          {registrationPhases && bulkReregistrationEnabled && (["best8", "final"] as const).map(phase => <BulkDeckRegistrationLink key={phase} tournamentId={tournamentId} group={1} phase={phase}
            onClick={event => { if ((deckDirty || full64MatchDirty) && !window.confirm(t("arenaPhases.discard"))) event.preventDefault(); }} />)}
        </div>
      )}

      {/* Bracket View Area */}
      <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 rounded-3xl shadow-2xl overflow-hidden">
        {/* Tabs */}
        <div className="flex overflow-x-auto border-b border-tint/10 bg-surface-inset/80 scrollbar-hide">
          {[1, 2, 3, 4, 5, 6, 7, 8].map(t => (
            <button
              key={t}
              onClick={() => setActiveTab(t)}
              className={`px-4 md:px-6 py-4 font-bold text-xs md:text-sm whitespace-nowrap transition-colors border-b-2 ${activeTab === t ? 'border-blue-500 text-info bg-blue-500/10' : 'border-transparent text-quiet hover:text-muted hover:bg-tint/5'}`}
            >
              タブ {String(t).padStart(2, '0')}
            </button>
          ))}
          <button
            onClick={() => setActiveTab("champion")}
            className={`px-4 md:px-6 py-4 font-black text-xs md:text-sm whitespace-nowrap transition-colors border-b-2 flex items-center space-x-2 ${activeTab === "champion" ? 'border-amber-500 text-warning bg-amber-500/10' : 'border-transparent text-warning hover:text-warning hover:bg-tint/5'}`}
          >
            <Trophy size={16} />
            <span>チャンピオン対抗戦</span>
          </button>
        </div>

        {/* Bracket Content */}
        <div className="p-4 md:p-8 bg-surface">
          {!bracketData ? (
            <div className="flex justify-center items-center h-[600px]">
              <div className="animate-spin w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full" />
            </div>
          ) : activeTab === "champion" ? (
            <BracketTree bracket={bracketData.champion_finals} isChampion={true} />
          ) : (
            <BracketTree bracket={bracketData.groups[activeTab as number - 1]} isChampion={false} />
          )}
        </div>
      </div>

      {/* Upload Form Area */}
      {!(registrationPhases && activeTab === "champion" && mode === "deck") && <div ref={formRef} className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-6 rounded-3xl shadow-2xl flex flex-col mt-12 scroll-mt-24">
        <h2 className="text-2xl font-black mb-6 text-center text-content-soft">データ登録フォーム</h2>
        {canEdit && published && mode === "deck" && (
          <p role="alert" className="mb-4 text-warning-bright">{t("arenaPhases.published")}</p>
        )}

        {/* Mode Switcher */}
        <div className="flex bg-surface-raised p-1 rounded-xl mb-6 ring-1 ring-tint/5 max-w-md mx-auto w-full">
          <button
            onClick={() => {if(mode==="match"&&full64MatchDirty&&!window.confirm("未保存の勝敗入力を破棄して編成登録へ移動しますか？"))return;setFull64MatchDirty(false);setMode("deck");}}
            className={`flex-1 py-3 text-sm font-bold rounded-lg transition-all ${mode === "deck" ? "bg-blue-500 text-heading shadow" : "text-subtle hover:text-muted"}`}
          >
            編成の登録
          </button>
          <button
            onClick={() => setMode("match")}
            className={`flex-1 py-3 text-sm font-bold rounded-lg transition-all ${mode === "match" ? "bg-emerald-500 text-heading shadow" : "text-subtle hover:text-muted"}`}
          >
            勝敗結果の登録
          </button>
        </div>

        <DeckRegistrationViewport>
          {mode === "deck" ? (
            <div className="space-y-6">
              <div ref={seedFieldRef} className="scroll-mt-24">
                <label className="block text-sm font-medium text-subtle mb-2">シード番号 (1-64)</label>
                <select
                  value={seed}
                  onChange={(e) => setSeed(parseInt(e.target.value))}
                  className="w-full bg-surface-raised/50 border border-control-line rounded-xl px-4 py-3 text-field-ink focus:outline-none focus:ring-2 focus:ring-focus transition-all appearance-none"
                >
                  {seeds.map(s => (
                    <option key={s} value={s}>シード {s}</option>
                  ))}
                </select>
              </div>

              {isLoadingRegisteredDecks ? (
                <p className="py-4 text-center text-sm text-quiet">編成を読み込んでいます...</p>
              ) : registeredDecks.length > 0 && deckScreen === "view" ? (
                <DeckRegistrationViewer
                  playerName={privateNames.name({seed})}
                  playerDetail={`シード ${seed} / 編成登録完了`}
                  playerIconUrl={formIcon} fallbackIconUrl={formServerIcon}
                  teams={selectedTeams}
                  characters={characters}
                  canEdit={canEdit && !published}
                  onEditPlayer={canEdit && !published ? editFull64PlayerInfo : undefined}
                  onEditTeams={canEdit && !published ? () => setDeckScreen("edit") : undefined}
                />
              ) : (
                <div className="space-y-6" data-registration-mode="edit">
                  <PrivatePlayerNameEditor sessionFetch={avatars.sessionFetch} tournamentId={Number(tournamentId)} seedNumber={seed} value={privateNames.players.find(p=>p.seed_number===seed)?.private_name??null} disabled={!canEdit || published} onSaved={async created => {
                    await privateNames.refresh();
                    if (created) void fetchBracket().catch(() => {});
                  }}/>
                  <PlayerIconEditor key={`full64-icon-${tournamentId}-${seed}`} iconUrl={formIcon} fallbackIconUrl={formServerIcon} disabled={!canEdit || published} busy={isUploadingIcon} onUpload={uploadFull64PlayerIcon} cropSettings={playerIconCropSettings} onCropSettingsChange={setPlayerIconCropSettings} />
                  <DeckRegistrationEditor
                    key={`full64-${tournamentId}-${seed}`}
                    teams={selectedTeams}
                    characters={characters}
                    saved={registeredDecks.length>0}
                    disabled={!canEdit || published}
                    dirty={deckDirty}
                    busy={isUploading?"analysis":""}
                    onTeamsChange={next=>{setSelectedTeams(next);setDeckDirty(true);}}
                    onAnalyze={analyzeFull64Teams}
                    onSave={handleSave}
                    onClose={()=>{
                      setSelectedTeams(normalizeSavedRegistrationTeams({decks:registeredDecks}));
                      setDeckDirty(false);
                      if (registeredDecks.length > 0) setDeckScreen("view");
                    }}
                  />
                </div>
              )}
            </div>
          ) : <><div className="mb-5 grid grid-cols-2 gap-4"><label className="text-xs font-bold text-subtle">攻撃側（左）<select value={attackerSeed} onChange={event=>{if(full64MatchDirty&&!window.confirm("未保存の勝敗入力を破棄して対戦Playerを変更しますか？"))return;setFull64MatchDirty(false);setAttackerSeed(Number(event.target.value));}} className="mt-1 w-full rounded-xl bg-surface-raised p-3">{seeds.map(value=><option key={value} value={value}>シード {value}</option>)}</select></label><label className="text-right text-xs font-bold text-subtle">防衛側（右）<select value={defenderSeed} onChange={event=>{if(full64MatchDirty&&!window.confirm("未保存の勝敗入力を破棄して対戦Playerを変更しますか？"))return;setFull64MatchDirty(false);setDefenderSeed(Number(event.target.value));}} className="mt-1 w-full rounded-xl bg-surface-raised p-3 text-left">{seeds.map(value=><option key={value} value={value}>シード {value}</option>)}</select></label></div><MatchResultEditor
            key={`full64-match-${attackerSeed}-${defenderSeed}-${matchStage}`}
            attacker={{id:attackerSeed,name:`Player ${attackerSeed}`,detail:`シード ${attackerSeed}`,...playerIcons(getPlayerBySeed(attackerSeed))}}
            defender={{id:defenderSeed,name:`Player ${defenderSeed}`,detail:`シード ${defenderSeed}`,...playerIcons(getPlayerBySeed(defenderSeed))}}
            attackerTeams={full64MatchTeams.attacker}
            defenderTeams={full64MatchTeams.defender}
            characters={characters}
            initialResult={registrationPhases ? phaseResult : undefined}
            existing={registrationPhases && Boolean(phaseMatch?.rounds.length)}
            correctionState={phaseMatch}
            disabled={!canEdit || (registrationPhases && (published || !phaseMatch?.can_register))}
            busy={isUploading}
            error={full64MatchError}
            onAnalyze={analyzeFull64Match}
            onSave={saveFull64Match}
            onDirtyChange={setFull64MatchDirty}
          /></>}
        </DeckRegistrationViewport>
      </div>}

    </main>
  );
}
