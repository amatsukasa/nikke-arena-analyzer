"use client";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PlusCircle, ChevronRight, Trash2, X, ShieldAlert, Edit2, LogOut, UserRound, Globe2, LockKeyhole, RefreshCw } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { useAuth } from "../../../context/AuthContext";
import RegistrationScopeBadge from "../../../components/RegistrationScopeBadge";
import BulkMatchRegistrationLink from "@/components/BulkMatchRegistrationLink";
import {
  apiErrorMessage,
  ChampionshipTitle,
  createTournamentFormScopeState,
  defaultChampionshipId,
  editTournamentFormScopeState,
  isValidDateInput,
  japanDateInputValue,
  normalizeTournament,
  REGISTRATION_SCOPE_DESCRIPTIONS,
  REGISTRATION_SCOPE_LABELS,
  RegistrationScope,
  TournamentSummary as Tournament,
} from "../../../lib/tournaments";
import { PublicationReadiness, publicationErrorLines, publicationSummary } from "../../../lib/publication";

export default function Home() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  const router = useRouter();
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [championships, setChampionships] = useState<ChampionshipTitle[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editTournamentId, setEditTournamentId] = useState<number | null>(null);
  const [chosenChampionshipId, setChosenChampionshipId] = useState("");
  const [newDate, setNewDate] = useState("");
  const [registrationScope, setRegistrationScope] = useState<RegistrationScope>("full_64");
  const [providerGameStartDate, setProviderGameStartDate] = useState("");
  const providerDateTouched = useRef(false);
  const providerDateInitialized = useRef(false);
  const formUserId = useRef<number | null>(null);
  const [saveError, setSaveError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [publicationUpdatingId, setPublicationUpdatingId] = useState<number | null>(null);
  const [rebuildingId, setRebuildingId] = useState<number | null>(null);
  const selectedChampionshipId = chosenChampionshipId ||
    (isModalOpen && editTournamentId === null ? defaultChampionshipId(championships) : "");

  const loadTournaments = async () => {
    const res = await fetch(`/api/tournaments?mine=true&_=${Date.now()}`, {
      cache: "no-store",
      headers: {
        "Cache-Control": "no-cache",
        "Pragma": "no-cache"
      }
    });
    if (!res.ok) {
      throw new Error("大会一覧の取得に失敗しました。");
    }
    const data = await res.json();
    setTournaments(data.map(normalizeTournament));
  };

  const loadChampionships = async () => {
    const res = await fetch("/api/championships", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("大会タイトル一覧の取得に失敗しました。");
    }
    const data = await res.json();
    setChampionships(data);
  };
  
  useEffect(() => {
    // 登録されたTournament（対戦データグループ）一覧を取得
    loadTournaments()
      .catch(err => console.error(err));

    // 管理者画面で登録された大会タイトル（Championship）一覧を取得
    loadChampionships()
      .catch(err => console.error(err));
  }, []);

  useEffect(() => {
    if (!isModalOpen || editTournamentId !== null || !user) return;
    if (formUserId.current !== user.id) {
      formUserId.current = user.id;
      providerDateTouched.current = false;
      providerDateInitialized.current = true;
      setProviderGameStartDate(user.game_start_date || "");
    } else if (!providerDateTouched.current && !providerDateInitialized.current) {
      setProviderGameStartDate(user.game_start_date || "");
      providerDateInitialized.current = true;
    }
  }, [isModalOpen, editTournamentId, user]);

  const openCreateModal = () => {
    setEditTournamentId(null);
    setSaveError("");
    setChosenChampionshipId("");
    setNewDate(japanDateInputValue());
    const scopeState = createTournamentFormScopeState(user?.game_start_date);
    setRegistrationScope(scopeState.registrationScope);
    setProviderGameStartDate(scopeState.providerGameStartDate);
    providerDateTouched.current = scopeState.providerDateTouched;
    providerDateInitialized.current = scopeState.providerDateInitialized;
    formUserId.current = user?.id ?? null;
    setIsModalOpen(true);
  };

  const openEditModal = (e: React.MouseEvent, t: any) => {
    e.preventDefault();
    setSaveError("");
    setEditTournamentId(t.id);
    setChosenChampionshipId(t.championship_id ? t.championship_id.toString() : "");
    setNewDate(t.date ? t.date.split('T')[0] : new Date().toISOString().split('T')[0]);
    const scopeState = editTournamentFormScopeState(normalizeTournament(t));
    setRegistrationScope(scopeState.registrationScope);
    setProviderGameStartDate(scopeState.providerGameStartDate);
    providerDateTouched.current = scopeState.providerDateTouched;
    providerDateInitialized.current = scopeState.providerDateInitialized;
    formUserId.current = user?.id ?? null;
    setIsModalOpen(true);
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (!selectedChampionshipId) {
      alert("大会名称（大会タイトル）を選択してください。まだ登録されていない場合は、管理者画面から登録してください。");
      return;
    }
    setSaveError("");
    if (providerGameStartDate && !isValidDateInput(providerGameStartDate)) {
      setSaveError("ゲーム開始日はYYYY-MM-DD形式の正しい日付で入力してください。");
      return;
    }
    setIsSaving(true);
    try {
      const champId = parseInt(selectedChampionshipId);
      const selectedChamp = championships.find(c => c.id === champId);
      const providerBody = {
        name: selectedChamp ? selectedChamp.name : "",
        championship_id: champId,
        provider_game_start_date: providerGameStartDate || null,
      };
      const body = editTournamentId
        ? providerBody
        : { ...providerBody, date: newDate || null, season: selectedChamp ? selectedChamp.name : "", registration_scope: registrationScope };
      const url = editTournamentId
        ? `/api/tournaments/${editTournamentId}`
        : "/api/tournaments";
      const response = await fetch(url, {
        method: editTournamentId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(apiErrorMessage(data, "大会の保存に失敗しました。"));
      }

      const normalized = normalizeTournament(data);

      setTournaments(prev => editTournamentId
        ? prev.map(tournament => tournament.id === normalized.id ? normalized : tournament)
        : [normalized, ...prev.filter(tournament => tournament.id !== normalized.id)]
      );
      setIsModalOpen(false);
      if (!editTournamentId) router.push(`/tournament/${normalized.id}`);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "大会の保存に失敗しました。");
    } finally {
      setIsSaving(false);
    }
  };

  const closeModal = () => {
    if (isSaving) return;
    setIsModalOpen(false);
    setSaveError("");
  };

  const handleDelete = async (e: React.MouseEvent, id: number) => {
    e.preventDefault(); // リンクへの遷移を防ぐ
    if (!window.confirm("この大会を削除してもよろしいですか？")) return;

    const response = await fetch(`/api/tournaments/${id}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      alert(data.detail || data.message || "Failed to delete tournament.");
    } else {
      setTournaments(prev => prev.filter(t => t.id !== id));
    }
  };

  const handleRebuildSnapshot = async (e: React.MouseEvent, id: number) => {
    e.preventDefault();
    if (!confirm("手動でスナップショットを再生成しますか？\n（通常は公開時に自動生成されます）")) return;

    setRebuildingId(id);
    try {
      const res = await fetch(`/api/tournaments/${id}/snapshot/rebuild`, {
        method: "POST",
      });
      if (res.ok) {
        alert("スナップショット再生成を開始しました");
      } else {
        const data = await res.json().catch(() => ({}));
        alert(`再生成リクエストに失敗しました: ${data.message || res.status}`);
      }
    } catch (err) {
      console.error(err);
      alert("通信エラーが発生しました");
    } finally {
      setRebuildingId(null);
    }
  };

  const handlePublicationToggle = async (e: React.MouseEvent, tournament: Tournament) => {
    e.preventDefault();
    e.stopPropagation();
    const isPublished = tournament.publication_status === "published";
    setPublicationUpdatingId(tournament.id);

    try {
      if (!isPublished) {
        const readinessResponse = await fetch(`/api/tournaments/${tournament.id}/publication`, {
          cache: "no-store",
        });
        const publication = await readinessResponse.json().catch(() => ({}));
        if (!readinessResponse.ok) {
          throw new Error(publication.detail || publication.message || "公開状態を確認できませんでした。");
        }

        const readiness = publication.readiness as PublicationReadiness;
        const summary = publicationSummary(readiness);
        const errorLines = publicationErrorLines(readiness);
        if (readiness.warnings?.length) {
          summary.push("", "確認事項:", ...readiness.warnings.map(warning => `・${warning}`));
        }
        if (!readiness.can_publish) {
          window.alert(`まだ公開できません。\n\n${summary.join("\n")}${errorLines.length ? `\n\n公開できない理由:\n${errorLines.join("\n")}` : ""}`);
          return;
        }
        if (!window.confirm(`この大会をトップページに公開しますか？\n\n${summary.join("\n")}`)) {
          return;
        }
      } else if (!window.confirm("この大会を非公開に戻しますか？\nトップページと集計結果から表示されなくなります。")) {
        return;
      }

      const response = await fetch(`/api/tournaments/${tournament.id}/publication`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ published: !isPublished }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || data.message || "公開状態を変更できませんでした。");
      }
      await loadTournaments();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "公開状態を変更できませんでした。");
    } finally {
      setPublicationUpdatingId(null);
    }
  };

  return (
    <main className="p-6 md:p-12 max-w-5xl mx-auto">
      <div className="relative group">
        <div className="absolute -inset-1 bg-gradient-to-r from-blue-500 to-purple-600 rounded-3xl blur opacity-25 group-hover:opacity-40 transition duration-1000"></div>
        <div className="relative bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-8 rounded-2xl shadow-2xl">
          <div className="flex flex-col lg:flex-row lg:justify-between lg:items-center gap-4 mb-6">
            <h1 className="text-2xl font-bold text-content">大会一覧</h1>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/account"
                className="p-2 text-subtle hover:text-heading hover:bg-tint/10 rounded-lg transition-colors"
                title="アカウント情報"
              >
                <UserRound size={18} />
              </Link>
              {user && user.role === 'admin' && (
                <Link
                  href="/admin"
                  className="flex items-center space-x-2 px-4 py-2 bg-surface-raised hover:bg-surface-hover ring-1 ring-tint/10 rounded-full font-bold transition-all text-muted hover:text-heading"
                >
                  <ShieldAlert size={16} />
                  <span className="text-sm">管理者画面へ</span>
                </Link>
              )}
              <button 
                onClick={openCreateModal}
                className="flex items-center space-x-2 px-4 py-2 bg-gradient-to-r from-action to-indigo-700 hover:from-action-hover hover:to-indigo-800 rounded-full font-bold shadow-lg transition-all active:scale-95 text-on-action"
              >
                <PlusCircle size={18} />
                <span>新規大会を作成</span>
              </button>
              <button 
                onClick={logout}
                className="flex items-center space-x-2 px-4 py-2 control-focus bg-danger-surface hover:bg-danger-raised ring-1 ring-red-400 text-danger-emphasis hover:text-heading rounded-full font-bold shadow-lg transition-all active:scale-95"
              >
                <LogOut size={16} />
                <span className="text-sm">ログアウト</span>
              </button>
            </div>
          </div>

          {tournaments.length === 0 ? (
            <div className="text-center py-12 text-subtle">
              <p>まだ大会が登録されていません。</p>
              <p className="text-sm mt-2">右上のボタンから最初の大会を作成してください。</p>
            </div>
          ) : (
            <div className="grid gap-4">
              {tournaments.map(t => (
                <div key={t.id}>
                <Link href={`/tournament/${t.id}`}>
                  <div className="flex items-center justify-between p-5 bg-tint/5 hover:bg-tint/10 ring-1 ring-tint/5 hover:ring-tint/20 transition-all rounded-xl group/item">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-lg font-bold text-content-soft group-hover/item:text-info transition-colors">{t.name}</div>
                        <span className="text-xs text-muted bg-surface-raised px-2 py-0.5 rounded font-mono">ID: {t.id}</span>
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-bold ring-1 ${
                          t.publication_status === "published"
                            ? "bg-emerald-500/10 text-success-bright ring-emerald-500/30"
                            : "bg-amber-500/10 text-warning-bright ring-amber-500/30"
                        }`}>
                          {t.publication_status === "published" ? <Globe2 size={12} /> : <LockKeyhole size={12} />}
                          {t.publication_status === "published" ? "公開中" : "下書き"}
                        </span>
                        <RegistrationScopeBadge scope={t.registration_scope} />
                      </div>
                      <div className="text-xs text-subtle mt-2 flex flex-wrap gap-x-4 gap-y-1">
                        <div>作成者: <span className="text-muted font-medium">{t.owner_name || t.creator_email || "未設定"}</span></div>
                        <div>開催日: <span className="text-muted font-medium">{t.date ? t.date.split('T')[0] : "未設定"}</span></div>
                        <div>ゲーム開始日: <span className="text-muted font-medium">{t.provider_game_start_date || "未設定"}</span></div>
                        <div>作成日: <span className="text-muted font-medium">{t.created_at ? new Date(t.created_at).toLocaleString('ja-JP') : "未記録"}</span></div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center space-x-2 sm:space-x-4">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={t.publication_status === "published"}
                        disabled={publicationUpdatingId === t.id}
                        onClick={(e) => handlePublicationToggle(e, t)}
                        className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-sm font-bold ring-1 transition-all disabled:cursor-wait disabled:opacity-50 ${
                          t.publication_status === "published"
                            ? "bg-emerald-500/15 text-success-bright ring-emerald-500/30 hover:bg-emerald-500/25"
                            : "bg-surface-raised text-muted ring-tint/10 hover:bg-surface-hover hover:text-heading"
                        }`}
                        title={t.publication_status === "published" ? "非公開に戻す" : "公開前の登録状況を確認する"}
                      >
                        {t.publication_status === "published" ? <Globe2 size={16} /> : <LockKeyhole size={16} />}
                        <span className="hidden sm:inline">
                          {publicationUpdatingId === t.id
                            ? "更新中"
                            : t.publication_status === "published" ? "公開中" : "公開する"}
                        </span>
                      </button>
                      <button 
                        onClick={(e) => handleRebuildSnapshot(e, t.id)}
                        disabled={rebuildingId === t.id}
                        className={`p-2 rounded-lg transition-all ${
                          rebuildingId === t.id
                            ? "text-info-bright bg-blue-400/20 cursor-wait animate-pulse"
                            : "text-quiet hover:text-info hover:bg-blue-400/10"
                        }`}
                        title="スナップショット再生成"
                      >
                        <RefreshCw size={18} className={rebuildingId === t.id ? "animate-spin" : ""} />
                      </button>
                      <button 
                        onClick={(e) => openEditModal(e, t)}
                        className="p-2 text-quiet hover:text-info hover:bg-blue-400/10 rounded-lg transition-all"
                        title="大会情報を編集"
                      >
                        <Edit2 size={18} />
                      </button>
                      <button 
                        onClick={(e) => handleDelete(e, t.id)}
                        className="p-2 text-quiet hover:text-danger hover:bg-red-400/10 rounded-lg transition-all"
                        title="大会を削除"
                      >
                        <Trash2 size={18} />
                      </button>
                      <ChevronRight className="text-quiet group-hover/item:text-info group-hover/item:translate-x-1 transition-all" />
                    </div>
                  </div>
                </Link>
                {t.publication_status!=="published" && <BulkMatchRegistrationLink tournamentId={t.id} />}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* カスタムポップアップ (Modal) */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-scrim/60 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface shadow-2xl ring-1 ring-tint/10 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-6 border-b border-tint/5">
              <h3 className="text-xl font-bold text-content">{editTournamentId ? "大会情報の編集" : "新規大会の作成"}</h3>
              <button type="button" onClick={closeModal} disabled={isSaving} aria-label="大会フォームを閉じる" className="control-focus rounded text-subtle hover:text-heading transition-colors disabled:cursor-not-allowed disabled:opacity-40">
                <X size={20} />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-subtle mb-2">大会名称 (大会タイトル)</label>
                {championships.length === 0 ? (
                  <div className="text-sm text-warning bg-amber-500/10 p-3 rounded-lg border border-amber-500/25 mb-4">
                    大会タイトルが登録されていません。先に管理者画面の「大会タイトル管理」から登録してください。
                  </div>
                ) : (
                  <select 
                    value={selectedChampionshipId}
                    onChange={(e) => setChosenChampionshipId(e.target.value)}
                    className="control-focus w-full bg-surface-raised/50 border border-control-line rounded-xl px-4 py-3 text-field-ink transition-all mb-4"
                  >
                    <option value="" disabled>-- 大会タイトルを選択 --</option>
                    {championships.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.date ? `(${c.date.split('T')[0]})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <fieldset className="space-y-2" aria-describedby="registration-scope-help registration-scope-warning">
                <legend className="text-sm font-medium text-muted">登録範囲</legend>
                {editTournamentId ? (
                  <div className="rounded-xl bg-tint/5 p-4 ring-1 ring-tint/10">
                    <RegistrationScopeBadge scope={registrationScope} />
                    <p id="registration-scope-help" className="mt-2 text-sm text-subtle">{REGISTRATION_SCOPE_DESCRIPTIONS[registrationScope]}</p>
                  </div>
                ) : (
                  <div className="grid gap-2">
                    {(Object.keys(REGISTRATION_SCOPE_LABELS) as RegistrationScope[]).map(scope => (
                      <label key={scope} className="flex cursor-pointer items-start gap-3 rounded-xl bg-tint/5 p-3 ring-1 ring-tint/10 hover:bg-tint/10">
                        <input
                          type="radio"
                          name="registration_scope"
                          value={scope}
                          checked={registrationScope === scope}
                          onChange={() => setRegistrationScope(scope)}
                          className="control-focus mt-1 accent-focus"
                        />
                        <span className="min-w-0"><span className="block font-bold text-content-soft">{REGISTRATION_SCOPE_LABELS[scope]}</span><span className="mt-1 block text-sm leading-6 text-subtle">{REGISTRATION_SCOPE_DESCRIPTIONS[scope]}</span></span>
                      </label>
                    ))}
                  </div>
                )}
                <p id="registration-scope-warning" className="text-xs leading-5 text-warning-bright">登録範囲は大会作成後に変更できません。選択を誤った場合は、大会を作り直す必要があります。</p>
              </fieldset>
              <div>
                <label htmlFor="provider-game-start-date" className="block text-sm font-medium text-muted">データ提供者のゲーム開始日</label>
                <p id="provider-game-start-date-help" className="mt-1 text-xs leading-5 text-subtle">この大会をシステムへ登録する人ではなく、大会データやスクリーンショットを提供した人のゲーム開始日です。代理登録の場合は変更してください。</p>
                <input
                  id="provider-game-start-date"
                  type="date"
                  aria-describedby="provider-game-start-date-help provider-game-start-date-profile"
                  value={providerGameStartDate}
                  onChange={event => {
                    providerDateTouched.current = true;
                    providerDateInitialized.current = true;
                    setProviderGameStartDate(event.target.value);
                  }}
                  className="control-focus mt-2 w-full rounded-xl border border-control-line bg-surface-raised/50 px-4 py-3 text-field-ink"
                />
                {!editTournamentId && user && !user.game_start_date && (
                  <p id="provider-game-start-date-profile" className="mt-2 text-xs text-warning-bright">プロフィールにゲーム開始日が設定されていません。分かる場合は入力してください。</p>
                )}
              </div>
              {saveError && (
                <div role="alert" className="text-sm text-danger-bright bg-danger-surface/40 border border-danger rounded-lg p-3">
                  {saveError}
                </div>
              )}
              <button 
                onClick={handleSave}
                disabled={championships.length === 0 || isSaving}
                className="control-focus w-full py-3 bg-gradient-to-r from-blue-700 to-indigo-600 rounded-xl font-bold text-on-action shadow-lg transition-all hover:shadow-blue-500/25 active:scale-95 disabled:opacity-50"
              >
                {isSaving ? "保存中..." : editTournamentId ? "更新する" : "作成する"}
              </button>
            </div>
          </div>
        </div>
      )}

    </main>
  );
}
