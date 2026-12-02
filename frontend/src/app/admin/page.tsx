'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useI18n } from "@/i18n/I18nProvider";
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import LocalizedLink from "@/components/LocalizedLink";
import DebutCharacterPicker from "@/components/admin/DebutCharacterPicker";
import { notifyCharacterCreated } from "@/hooks/useCharacterCatalog";
import CharacterTemplatesAdmin from '../../components/admin/CharacterTemplatesAdmin';


interface User {
  id: number;
  email: string;
  role: string;
  is_banned: boolean;
  approval_status: 'pending' | 'active' | 'rejected';
  provider_name?: string | null;
  created_at: string;
}

interface AdminCharacter {
  char_id: number;
  char_name: string;
  rarity: string;
  element: string | null;
  manufacturer: string | null;
  burst_phase: string | null;
  weapon: string | null;
  class_type: string | null;
  has_template: boolean;
  template_count: number;
  image_url: string | null;
  is_arena_relevant: boolean;
}

const TITLE_SETTINGS = ["deck_registration_phases", "is_champion_arena", "include_in_statistics"] as const;
type TitleSetting = typeof TITLE_SETTINGS[number];
const titleSettingLabels: Record<TitleSetting,string> = {deck_registration_phases:"arenaPhases.enable", is_champion_arena:"titleSettings.arenaClassification", include_in_statistics:"titleSettings.hasMatchData"};
const CHARACTER_PAGE_SIZE = 30;

function AdminCharacterIcon({ character }: { character: AdminCharacter }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [character.image_url]);
  return character.image_url && !failed ? (
    <img
      src={character.image_url}
      alt={character.char_name}
      className="h-full w-full object-cover"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="text-xs font-bold text-slate-500">{character.char_name.substring(0, 2)}</span>
  );
}

export default function AdminPage() {
  const {t}=useI18n();
  const { user: currentUser, token, isLoading, apiFetch } = useAuth();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<'users' | 'characters' | 'championships' | 'templates'>('users');
  const [templateCharacterFilter, setTemplateCharacterFilter] = useState<{
    id: number;
    name: string;
  } | null>(null);

  // ユーザー管理用ステート
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);

  // キャラクター管理用ステート
  const [characters, setCharacters] = useState<AdminCharacter[]>([]);
  const [charsLoading, setCharsLoading] = useState(false);
  const [charsError, setCharsError] = useState('');
  const [charactersTotal, setCharactersTotal] = useState(0);
  const [characterOffset, setCharacterOffset] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [filterRarity, setFilterRarity] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const characterRequest = useRef<AbortController | null>(null);
  const characterRequestGeneration = useRef(0);

  // 大会タイトル(Championship)管理用ステート
  const [championships, setChampionships] = useState<any[]>([]);
  const [champsLoading, setChampsLoading] = useState(false);
  const [isChampModalOpen, setIsChampModalOpen] = useState(false);
  const [champModalMode, setChampModalMode] = useState<'create' | 'edit'>('create');
  const [editingChampId, setEditingChampId] = useState<number | null>(null);
  const [formChampName, setFormChampName] = useState('');
  const [formChampDate, setFormChampDate] = useState('');
  const [formChampOrder, setFormChampOrder] = useState('');
  const [formArenaResultsEnabled, setFormArenaResultsEnabled] = useState<boolean | null>(null);
  const [formArenaLegacyId, setFormArenaLegacyId] = useState("");
  const [savingChampionship, setSavingChampionship] = useState(false);
  const [formTitleSettings,setFormTitleSettings]=useState<Record<TitleSetting,boolean|null>>({deck_registration_phases:false,is_champion_arena:false,include_in_statistics:true});
  const [editingTitleSettings,setEditingTitleSettings]=useState<any>(null);
  const [debutIds, setDebutIds] = useState<number[]>([]);
  const [savingDebut, setSavingDebut] = useState(false);
  const arenaResultInputEnabled = formArenaResultsEnabled ?? editingTitleSettings?.arena_results_enabled
    ?? editingTitleSettings?.is_champion_arena
    ?? (editingTitleSettings?.linked_tournaments ?? []).some((row: { is_champion_arena: boolean }) => row.is_champion_arena);
  const resultOnlyTitle = arenaResultInputEnabled && formTitleSettings.include_in_statistics === false
    && !editingTitleSettings?.linked_tournaments?.length;

  useEffect(() => {
    if (window.location.hash === '#championships') setActiveTab('championships');
  }, []);

  // 共通エラー・メッセージ
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [modalError, setModalError] = useState('');

  // 新規追加・編集モーダル用ステート
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingCharId, setEditingCharId] = useState<number | null>(null);

  // フォームステート
  const [formName, setFormName] = useState('');
  const [formRarity, setFormRarity] = useState('SSR');
  const [formClassType, setFormClassType] = useState('火力型');
  const [formElement, setFormElement] = useState('灼熱');
  const [formManufacturer, setFormManufacturer] = useState('エリシオン');
  const [formBurstPhase, setFormBurstPhase] = useState('3');
  const [formWeapon, setFormWeapon] = useState('AR');
  const [formIsArenaRelevant, setFormIsArenaRelevant] = useState(false);

  const rarities = ['SSR', 'SR', 'R'];
  const classTypes = ['火力型', '支援型', '防御型'];
  const elements = ['灼熱', '水冷', '風圧', '鉄甲', '電撃'];
  const manufacturers = ['エリシオン', 'ミシリス', 'テトラ', 'ピルグリム', 'アブノーマル'];
  const burstPhases = ['1', '2', '3', 'A'];
  const weapons = ['AR', 'SR', 'SG', 'RL', 'SMG', 'MG'];

  // 認証と管理者権限のガード
  useEffect(() => {
    if (!isLoading) {
      if (!token) {
        router.push('/secret-login');
      } else if (currentUser?.role !== 'admin') {
        alert('管理者権限が必要です。');
        router.push('/staff');
      } else {
        fetchUsers();
        fetchChampionships();
      }
    }
  }, [isLoading, token, currentUser, router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchTerm(searchTerm.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    if (isLoading || !token || currentUser?.role !== 'admin' || activeTab !== 'characters') {
      characterRequest.current?.abort();
      return;
    }
    void fetchCharacters();
    return () => characterRequest.current?.abort();
    // apiFetch is provided by the authenticated context; request generation
    // prevents an older response from replacing the selected page.
  }, [activeTab, characterOffset, debouncedSearchTerm, filterRarity, filterClass, isLoading, token, currentUser?.role]);

  const fetchChampionships = async () => {
    setChampsLoading(true);
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const response = await apiFetch(`${apiUrl}/api/admin/championships`,{cache:"no-store"});
      if (!response.ok) {
        throw new Error('大会タイトル一覧の取得に失敗しました。');
      }
      const data = await response.json();
      setChampionships(data);
    } catch (err: any) {
      setError(err.message || '大会タイトルの取得に失敗しました。');
    } finally {
      setChampsLoading(false);
    }
  };

  const handleChampSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingChampionship) return;
    setError('');
    setMessage('');
    setModalError('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

    const personalSettingsChanged = champModalMode === "edit" && (formArenaResultsEnabled !== null || formArenaLegacyId !== "");
    const saveAnalysisSettings = !personalSettingsChanged || TITLE_SETTINGS.some(key => formTitleSettings[key] !== editingTitleSettings?.[key]);
    if (saveAnalysisSettings && TITLE_SETTINGS.some(key=>formTitleSettings[key]===null)) {
      setModalError(t("titleSettings.resolveConflict"));
      return;
    }
    const requiresApply = saveAnalysisSettings && (editingTitleSettings?.linked_tournaments??[]).some((row:any)=>TITLE_SETTINGS.some(key=>row[key]!==formTitleSettings[key]));
    if (requiresApply && !window.confirm(t("titleSettings.confirmApply",{count:editingTitleSettings.linked_tournaments.length}))) return;
    const payload = {
      name: formChampName.trim(),
      date: formChampDate ? formChampDate : null,
      display_order: formChampOrder === "" ? null : Number(formChampOrder),
      debut_character_ids: debutIds,
      ...(saveAnalysisSettings ? formTitleSettings : {}),
      ...(formArenaResultsEnabled !== null ? { arena_results_enabled: formArenaResultsEnabled } : {}),
      ...(formArenaLegacyId ? { arena_result_legacy_tournament_ids: [Number(formArenaLegacyId)] } : {}),
      apply_to_existing: requiresApply,
      ...(editingTitleSettings?{settings_revision:editingTitleSettings.settings_revision}:{})
    };

    setSavingChampionship(true);
    try {
      const legacyId = payload.arena_result_legacy_tournament_ids?.[0];
      if (legacyId !== undefined) {
        const preview = await apiFetch(`${apiUrl}/api/admin/champion-arena-tournaments/${legacyId}/result-link-preview`, { cache: "no-store" });
        if (!preview.ok) throw new Error(t("titleSettings.legacyResultLookupError", { id: legacyId }));
        const master = await preview.json() as { id: number; title: string };
        if (!window.confirm(t("titleSettings.confirmLegacyResultLink", {
          title: payload.name, id: master.id, legacyTitle: master.title,
        }))) return;
      }
      let response;
      if (champModalMode === 'create') {
        response = await apiFetch(`${apiUrl}/api/championships`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } else {
        response = await apiFetch(`${apiUrl}/api/championships/${editingChampId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }

      const data = await response.json();
      if (!response.ok) {
        let errMsg = '大会タイトルの保存に失敗しました。';
        if (data && data.detail) {
          if (typeof data.detail === 'string') {
            errMsg = data.detail;
          } else if (Array.isArray(data.detail)) {
            errMsg = data.detail.map((err: any) => `${err.loc.join('.')}: ${err.msg}`).join(', ');
          }
        }
        throw new Error(errMsg);
      }

      setMessage(champModalMode === 'create' ? '大会タイトルを新規追加しました。' : '大会タイトルを更新しました。');
      setIsChampModalOpen(false);
      fetchChampionships();
    } catch (err: any) {
      setModalError(err.message || 'エラーが発生しました。');
    } finally {
      setSavingChampionship(false);
    }
  };

  async function saveLegacyDebutRoster() {
    if (!editingChampId || !editingTitleSettings || savingDebut) return;
    setSavingDebut(true);
    setModalError('');
    try {
      const response = await apiFetch(`/api/championships/${editingChampId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editingTitleSettings.name,
          settings_revision: editingTitleSettings.settings_revision,
          debut_character_ids: debutIds,
        }),
      });
      if (!response.ok) throw new Error(t("articles.saveError"));
      setEditingTitleSettings(await response.json());
      setMessage(t("seasonSummary.debutSaved"));
      setIsChampModalOpen(false);
      void fetchChampionships();
    } catch {
      setModalError(t("articles.saveError"));
    } finally {
      setSavingDebut(false);
    }
  }

  const handleDeleteChamp = async (id: number, name: string) => {
    if (!window.confirm(`「${name}」を削除してもよろしいですか？\n※この大会に関連する対戦データやプレイヤー情報などもすべて削除されます。`)) {
      return;
    }
    setError('');
    setMessage('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

    try {
      const response = await apiFetch(`${apiUrl}/api/championships/${id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || '削除に失敗しました。');
      }
      setMessage(`「${name}」を削除しました。`);
      fetchChampionships();
    } catch (err: any) {
      setError(err.message || '削除中にエラーが発生しました。');
    }
  };

  const openChampModal = (mode: 'create' | 'edit', champ?: any) => {
    setChampModalMode(mode);
    setError('');
    setMessage('');
    setModalError('');
    setDebutIds(champ?.debut_character_ids ?? []);
    setFormArenaResultsEnabled(mode === "create" ? false : null);
    setFormArenaLegacyId("");
    if (mode === 'edit' && champ) {
      setEditingChampId(champ.id);
      setEditingTitleSettings(champ);
      setFormTitleSettings({deck_registration_phases:champ.deck_registration_phases, is_champion_arena:champ.is_champion_arena, include_in_statistics:champ.include_in_statistics});
      setFormChampName(champ.name);
      setFormChampDate(champ.date ? champ.date.split('T')[0] : '');
      setFormChampOrder(champ.display_order == null ? '' : String(champ.display_order));
    } else {
      setEditingChampId(null);
      setEditingTitleSettings(null);
      setFormTitleSettings({deck_registration_phases:false,is_champion_arena:false,include_in_statistics:true});
      setFormChampName('');
      setFormChampDate(new Date().toISOString().split('T')[0]);
      setFormChampOrder('');
    }
    setIsChampModalOpen(true);
  };

  const fetchUsers = async () => {
    setUsersLoading(true);
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    try {
      const response = await apiFetch(`${apiUrl}/api/auth/users`);
      if (!response.ok) {
        throw new Error('ユーザー一覧の取得に失敗しました。');
      }
      const data = await response.json();
      setUsers(data);
    } catch (err: any) {
      setError(err.message || '通信エラーが発生しました。');
    } finally {
      setUsersLoading(false);
    }
  };

  const fetchCharacters = async () => {
    characterRequest.current?.abort();
    const controller = new AbortController();
    characterRequest.current = controller;
    const generation = ++characterRequestGeneration.current;
    setCharsLoading(true);
    setCharsError('');
    try {
      const params = new URLSearchParams({
        offset: String(characterOffset),
        limit: String(CHARACTER_PAGE_SIZE),
      });
      if (debouncedSearchTerm) params.set('query', debouncedSearchTerm);
      if (filterRarity) params.set('rarity', filterRarity);
      if (filterClass) params.set('class_type', filterClass);
      const response = await apiFetch(`/api/admin/all-characters?${params}`, {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error('キャラクター一覧の取得に失敗しました。');
      }
      const data = await response.json();
      if (generation !== characterRequestGeneration.current) return;
      const lastValidOffset = data.total > 0
        ? Math.floor((data.total - 1) / CHARACTER_PAGE_SIZE) * CHARACTER_PAGE_SIZE
        : 0;
      if (characterOffset > lastValidOffset) {
        setCharacterOffset(lastValidOffset);
        return;
      }
      setCharacters(data.characters);
      setCharactersTotal(data.total);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (generation === characterRequestGeneration.current) {
        setCharsError(err.message || 'キャラクターデータの取得に失敗しました。');
      }
    } finally {
      if (generation === characterRequestGeneration.current) setCharsLoading(false);
    }
  };

  const handleBanToggle = async (userId: number, isBanned: boolean) => {
    setError('');
    setMessage('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    const action = isBanned ? 'unban' : 'ban';

    try {
      const response = await apiFetch(`${apiUrl}/api/auth/users/${userId}/${action}`, {
        method: 'PUT',
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || data.message || '操作に失敗しました。');
      }

      setMessage(data.message || '操作が成功しました。');
      fetchUsers();
    } catch (err: any) {
      setError(err.message || 'エラーが発生しました。');
    }
  };

  const handleRoleToggle = async (userId: number, currentRole: string) => {
    setError('');
    setMessage('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    const newRole = currentRole === 'admin' ? 'contributor' : 'admin';

    if (!window.confirm(`権限を ${newRole === 'admin' ? '管理者' : '一般スタッフ'} に変更してもよろしいですか？`)) {
      return;
    }

    try {
      const response = await apiFetch(`${apiUrl}/api/auth/users/${userId}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role: newRole }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || data.message || '権限変更に失敗しました。');
      }

      setMessage(data.message || '権限を変更しました。');
      fetchUsers();
    } catch (err: any) {
      setError(err.message || 'エラーが発生しました。');
    }
  };

  const handleApproval = async (userId: number, status: 'active' | 'rejected') => {
    const actionLabel = status === 'active' ? '承認' : '拒否';
    if (!window.confirm(`このスタッフ登録依頼を${actionLabel}しますか？`)) return;
    setError('');
    setMessage('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    try {
      const response = await apiFetch(`${apiUrl}/api/auth/users/${userId}/approval`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || `${actionLabel}に失敗しました。`);
      }
      setMessage(`スタッフ登録依頼を${actionLabel}しました。`);
      fetchUsers();
    } catch (err: any) {
      setError(err.message || `${actionLabel}に失敗しました。`);
    }
  };

  // キャラクター作成・編集モーダルを開く
  const openModal = (mode: 'create' | 'edit', char?: AdminCharacter) => {
    setModalMode(mode);
    setError('');
    setMessage('');
    if (mode === 'edit' && char) {
      setEditingCharId(char.char_id);
      setFormName(char.char_name);
      setFormRarity(char.rarity);
      setFormClassType(char.class_type || '火力型');
      setFormElement(char.element || '灼熱');
      setFormManufacturer(char.manufacturer || 'エリシオン');
      setFormBurstPhase(char.burst_phase || '3');
      setFormWeapon(char.weapon || 'AR');
      setFormIsArenaRelevant(char.is_arena_relevant);
    } else {
      setEditingCharId(null);
      setFormName('');
      setFormRarity('SSR');
      setFormClassType('火力型');
      setFormElement('灼熱');
      setFormManufacturer('エリシオン');
      setFormBurstPhase('3');
      setFormWeapon('AR');
      setFormIsArenaRelevant(false);
    }
    setIsModalOpen(true);
  };

  // キャラクターの追加・編集処理送信
  const handleCharacterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

    const payload = {
      name: formName,
      rarity: formRarity,
      class_type: formClassType,
      element: formElement,
      manufacturer: formManufacturer,
      burst_phase: formBurstPhase,
      weapon: formWeapon,
      is_arena_relevant: formIsArenaRelevant,
    };

    try {
      let response;
      if (modalMode === 'create') {
        response = await apiFetch(`${apiUrl}/api/characters`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } else {
        response = await apiFetch(`${apiUrl}/api/characters/${editingCharId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || 'キャラクターの保存に失敗しました。');
      }

      setMessage(modalMode === 'create' ? 'キャラクターを新規登録しました。' : 'キャラクター情報を更新しました。');
      if (modalMode === 'create') notifyCharacterCreated();
      setIsModalOpen(false);
      fetchCharacters();
    } catch (err: any) {
      setError(err.message || 'エラーが発生しました。');
    }
  };

  // キャラクターの削除
  const handleDeleteCharacter = async (charId: number, charName: string) => {
    if (!window.confirm(`「${charName}」を完全に削除してもよろしいですか？\n※関連するアリーナ分析用テンプレート画像もすべて削除されます。この操作は取り消せません。`)) {
      return;
    }
    setError('');
    setMessage('');
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

    try {
      const response = await apiFetch(`${apiUrl}/api/characters/${charId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || '削除に失敗しました。');
      }
      setMessage(`「${charName}」を削除しました。`);
      fetchCharacters();
    } catch (err: any) {
      setError(err.message || '削除中にエラーが発生しました。');
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col justify-center items-center h-screen bg-slate-950 text-slate-100 gap-4">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-800 border-t-indigo-500"></div>
        <p className="text-slate-400 text-sm">システムデータをロード中...</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8">
      {/* 画面ヘッダー */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-2xl mb-8">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-100">⚙️ 管理者専用ポータル</h1>
            <p className="text-slate-400 text-sm mt-1">
              スタッフアカウント管理およびキャラクターのデータベース管理を行います。
            </p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => router.push('/staff')}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium px-4 py-2 rounded-lg text-sm transition"
            >
              ← 大会一覧へ
            </button>
            {activeTab !== 'templates' && (
              <button
                onClick={() => {
                  if (activeTab === 'users') fetchUsers();
                  else if (activeTab === 'characters') fetchCharacters();
                  else fetchChampionships();
                }}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium px-4 py-2 rounded-lg text-sm transition animate-pulse"
              >
                🔄 最新情報に更新
              </button>
            )}
          </div>
        </div>

        {/* タブ切り替えバー */}
        <div className="flex overflow-x-auto border-b border-slate-800 mt-6 gap-2">
          <button
            onClick={() => {
              setActiveTab('users');
              setError('');
              setMessage('');
            }}
            className={`px-5 py-2.5 font-medium text-sm transition relative ${
              activeTab === 'users' ? 'text-indigo-400 border-b-2 border-indigo-500 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            👥 ユーザー管理
          </button>
          <button
            onClick={() => {
              setActiveTab('characters');
              setError('');
              setMessage('');
            }}
            className={`px-5 py-2.5 font-medium text-sm transition relative ${
              activeTab === 'characters' ? 'text-indigo-400 border-b-2 border-indigo-500 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            🛡️ キャラクター管理
          </button>
          <button
            onClick={() => {
              setActiveTab('championships');
              setError('');
              setMessage('');
            }}
            className={`px-5 py-2.5 font-medium text-sm transition relative ${
              activeTab === 'championships' ? 'text-indigo-400 border-b-2 border-indigo-500 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            🏆 大会タイトル管理
          </button>
          <button
            onClick={() => {
              setTemplateCharacterFilter(null);
              setActiveTab('templates');
              setError('');
              setMessage('');
            }}
            className={`whitespace-nowrap px-5 py-2.5 font-medium text-sm transition relative ${
              activeTab === 'templates' ? 'text-indigo-400 border-b-2 border-indigo-500 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            🖼️ Characterテンプレート管理
          </button>
          {currentUser?.role === "admin" && (
            <LocalizedLink href="/admin/articles" prefetch={false} className="whitespace-nowrap px-5 py-2.5 text-sm font-medium text-slate-400 hover:text-slate-200">
              {t("articles.admin")}
            </LocalizedLink>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-red-950/50 border border-red-800 text-red-300 px-4 py-3 rounded-lg text-sm mb-6">
          {error}
        </div>
      )}
      {message && (
        <div className="bg-emerald-950/50 border border-emerald-800 text-emerald-300 px-4 py-3 rounded-lg text-sm mb-6">
          {message}
        </div>
      )}

      {/* --- タブ内容1: ユーザー管理 --- */}
      {activeTab === 'users' && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-2xl">
          <h2 className="text-lg font-bold text-slate-100 mb-4">登録スタッフアカウント一覧</h2>
          {usersLoading ? (
            <div className="text-center py-8 text-slate-400 text-sm">ユーザー情報を読み込み中...</div>
          ) : (
            <div className="overflow-x-auto border border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800">
                    <th className="p-4">ID</th>
                    <th className="p-4">メールアドレス</th>
                    <th className="p-4">権限</th>
                    <th className="p-4">ステータス</th>
                    <th className="p-4">登録日</th>
                    <th className="p-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-300">
                  {users.map((u) => {
                    const isSelf = u.id === currentUser?.id;
                    return (
                      <tr key={u.id} className="hover:bg-slate-900/50 transition">
                        <td className="p-4">{u.id}</td>
                        <td className="p-4 font-medium text-slate-200">
                          <div>{u.email} {isSelf && <span className="text-indigo-400 text-xs ml-1">(あなた)</span>}</div>
                          {u.provider_name && <div className="mt-1 text-xs text-slate-500">{u.provider_name}</div>}
                        </td>
                        <td className="p-4">
                          <span className={`px-2.5 py-1 rounded text-xs font-semibold ${
                            u.role === 'admin' 
                              ? 'bg-amber-950/50 text-amber-400 border border-amber-800/30' 
                              : 'bg-indigo-950/50 text-indigo-400 border border-indigo-800/30'
                          }`}>
                            {u.role === 'admin' ? '管理者' : '登録スタッフ'}
                          </span>
                        </td>
                        <td className="p-4">
                          <span className={`px-2.5 py-1 rounded text-xs font-semibold ${
                            u.approval_status === 'pending'
                              ? 'bg-amber-950/50 text-amber-300 border border-amber-800/30'
                              : u.approval_status === 'rejected'
                              ? 'bg-slate-800 text-slate-400 border border-slate-700'
                              : u.is_banned
                              ? 'bg-red-950/50 text-red-400 border border-red-800/30' 
                              : 'bg-emerald-950/50 text-emerald-400 border border-emerald-800/30'
                          }`}>
                            {u.approval_status === 'pending'
                              ? '承認待ち'
                              : u.approval_status === 'rejected'
                              ? '却下'
                              : u.is_banned ? '停止中' : '有効'}
                          </span>
                        </td>
                        <td className="p-4 text-slate-500">
                          {new Date(u.created_at).toLocaleDateString('ja-JP')}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex justify-end gap-2">
                            {u.approval_status === 'pending' && (
                              <>
                                <button
                                  onClick={() => handleApproval(u.id, 'active')}
                                  className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                                >
                                  承認
                                </button>
                                <button
                                  onClick={() => handleApproval(u.id, 'rejected')}
                                  className="rounded border border-red-800 bg-red-950/40 px-3 py-1.5 text-xs font-bold text-red-300 hover:bg-red-900/60"
                                >
                                  拒否
                                </button>
                              </>
                            )}
                            <button
                              onClick={() => handleRoleToggle(u.id, u.role)}
                              className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium px-3 py-1.5 rounded transition disabled:opacity-40 disabled:cursor-not-allowed"
                              disabled={isSelf}
                              title={isSelf ? '自分の権限は変更できません' : '権限を切り替えます'}
                            >
                              権限切替
                            </button>
                            <button
                              onClick={() => handleBanToggle(u.id, u.is_banned)}
                              className={`text-xs font-medium px-3 py-1.5 rounded transition disabled:opacity-40 disabled:cursor-not-allowed ${
                                u.is_banned 
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white' 
                                  : 'bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/40'
                              }`}
                              disabled={isSelf}
                              title={isSelf ? '自分自身を停止することはできません' : u.is_banned ? '停止を解除します' : 'アカウントを停止します'}
                            >
                              {u.is_banned ? '解除' : 'BAN'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* --- タブ内容2: キャラクター管理 --- */}
      {activeTab === 'characters' && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-2xl">
          {/* コントロールパネル */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <input
                type="text"
                placeholder="🔍 キャラクター名で検索..."
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setCharacterOffset(0); }}
                className="bg-slate-950 border border-slate-800 rounded-lg px-4 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 w-full md:w-64 transition"
              />
              <select
                value={filterRarity}
                onChange={(e) => { setFilterRarity(e.target.value); setCharacterOffset(0); }}
                className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-300 focus:outline-none focus:border-indigo-500 transition"
              >
                <option value="">全てのレア度</option>
                {rarities.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
              <select
                value={filterClass}
                onChange={(e) => { setFilterClass(e.target.value); setCharacterOffset(0); }}
                className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-300 focus:outline-none focus:border-indigo-500 transition"
              >
                <option value="">全てのクラス</option>
                {classTypes.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <button
                onClick={() => openModal('create')}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium px-4 py-2.5 rounded-lg text-sm transition flex items-center gap-2 shadow-lg shadow-indigo-900/30 w-full md:w-auto justify-center"
              >
                ➕ キャラクター新規追加
              </button>
            </div>
          </div>

          {charsError ? (
            <div className="py-8 text-center text-sm text-red-300">
              <p>{charsError}</p>
              <button onClick={() => void fetchCharacters()} className="mt-3 rounded bg-indigo-600 px-4 py-2 font-bold text-white">再試行</button>
            </div>
          ) : charsLoading ? (
            <div className="text-center py-8 text-slate-400 text-sm">キャラクターデータを取得中...</div>
          ) : (
            <div className="overflow-x-auto border border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800">
                    <th className="p-4 w-16">画像</th>
                    <th className="p-4">名前</th>
                    <th className="p-4">レア度</th>
                    <th className="p-4">クラス</th>
                    <th className="p-4">バースト</th>
                    <th className="p-4">属性</th>
                    <th className="p-4">メーカー</th>
                    <th className="p-4">武器</th>
                    <th className="p-4">アリーナ向け</th>
                    <th className="p-4">テンプレート数</th>
                    <th className="p-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-300">
                  {characters.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="p-8 text-center text-slate-500">
                        該当するキャラクターが見つかりません。
                      </td>
                    </tr>
                  ) : (
                    characters.map((c) => (
                      <tr key={c.char_id} className="hover:bg-slate-900/50 transition">
                        <td className="p-4">
                          <div className="w-10 h-10 rounded-full border border-slate-700 overflow-hidden bg-slate-950 flex items-center justify-center">
                            <AdminCharacterIcon character={c} />
                          </div>
                        </td>
                        <td className="p-4 font-semibold text-slate-200">{c.char_name}</td>
                        <td className="p-4">
                          <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                            c.rarity === 'SSR' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                            c.rarity === 'SR' ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30' :
                            'bg-slate-500/20 text-slate-400 border border-slate-500/30'
                          }`}>
                            {c.rarity}
                          </span>
                        </td>
                        <td className="p-4">
                          <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                            c.class_type === '火力型' ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
                            c.class_type === '支援型' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                            'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                          }`}>
                            {c.class_type || '未設定'}
                          </span>
                        </td>
                        <td className="p-4 text-slate-300 font-semibold">{c.burst_phase ? `B${c.burst_phase}` : '-'}</td>
                        <td className="p-4 text-slate-400">{c.element || '-'}</td>
                        <td className="p-4 text-slate-400 text-xs">{c.manufacturer || '-'}</td>
                        <td className="p-4 text-slate-400">{c.weapon || '-'}</td>
                        <td className="p-4">
                          <span className={c.is_arena_relevant ? 'text-emerald-400 font-bold' : 'text-slate-600'}>
                            {c.is_arena_relevant ? '対象' : '対象外'}
                          </span>
                        </td>
                        <td className="p-4">
                          {c.template_count > 0 ? (
                            <button
                              type="button"
                              aria-label={`${c.char_name}のテンプレート${c.template_count}枚を見る`}
                              onClick={() => {
                                setTemplateCharacterFilter({ id: c.char_id, name: c.char_name });
                                setActiveTab('templates');
                              }}
                              className="whitespace-nowrap rounded px-2 py-0.5 text-xs font-bold text-indigo-300 underline decoration-indigo-400/70 underline-offset-2 transition hover:bg-indigo-500/20 hover:text-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                            >
                              {c.template_count}枚を見る →
                            </button>
                          ) : (
                            <span className="whitespace-nowrap px-2 py-0.5 text-xs text-slate-500">
                              0枚
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => openModal('edit', c)}
                              className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium px-3 py-1.5 rounded transition"
                            >
                              編集
                            </button>
                            <button
                              onClick={() => handleDeleteCharacter(c.char_id, c.char_name)}
                              className="bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/40 text-xs font-medium px-3 py-1.5 rounded transition"
                            >
                              削除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
          {!charsError && charactersTotal > 0 && (
            <div className="mt-4 flex items-center justify-between gap-3 text-sm text-slate-400">
              <button disabled={characterOffset === 0 || charsLoading} onClick={() => setCharacterOffset(Math.max(0, characterOffset - CHARACTER_PAGE_SIZE))} className="rounded border border-slate-700 px-4 py-2 disabled:opacity-40">前へ</button>
              <span>{Math.floor(characterOffset / CHARACTER_PAGE_SIZE) + 1} / {Math.max(1, Math.ceil(charactersTotal / CHARACTER_PAGE_SIZE))} ページ（{charactersTotal}件）</span>
              <button disabled={characterOffset + CHARACTER_PAGE_SIZE >= charactersTotal || charsLoading} onClick={() => setCharacterOffset(characterOffset + CHARACTER_PAGE_SIZE)} className="rounded border border-slate-700 px-4 py-2 disabled:opacity-40">次へ</button>
            </div>
          )}
        </div>
      )}

      {/* --- タブ内容3: 大会タイトル管理 --- */}
      {activeTab === 'championships' && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-2xl">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <h2 className="text-lg font-bold text-slate-100">大会タイトル一覧</h2>
            <button
              onClick={() => openChampModal('create')}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium px-4 py-2.5 rounded-lg text-sm transition flex items-center gap-2 shadow-lg shadow-indigo-900/30 justify-center"
            >
              ➕ 大会タイトル新規追加
            </button>
          </div>

          {champsLoading ? (
            <div className="text-center py-8 text-slate-400 text-sm">大会タイトルをロード中...</div>
          ) : (
            <div className="overflow-x-auto border border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800">
                    <th className="p-4 w-24">ID</th>
                    <th className="p-4">大会タイトル名称</th>
                    <th className="p-4">開催日</th>
                    <th className="p-4">登録日時</th>
                    <th className="p-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-300">
                  {championships.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-500">
                        大会タイトルが登録されていません。
                      </td>
                    </tr>
                  ) : (
                    championships.map((champ) => (
                      <tr key={champ.id} className="hover:bg-slate-900/50 transition">
                        <td className="p-4">{champ.id}</td>
                        <td className="p-4 font-semibold text-slate-200">{champ.name}</td>
                        <td className="p-4 text-slate-300">
                          {champ.date ? champ.date.split('T')[0] : '未設定'}
                        </td>
                        <td className="p-4 text-slate-500">
                          {new Date(champ.created_at).toLocaleDateString('ja-JP')} {new Date(champ.created_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => openChampModal('edit', champ)}
                              className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium px-3 py-1.5 rounded transition"
                            >
                              編集
                            </button>
                            <button
                              onClick={() => handleDeleteChamp(champ.id, champ.name)}
                              className="bg-red-950/40 hover:bg-red-900/60 text-red-400 border border-red-800/40 text-xs font-medium px-3 py-1.5 rounded transition"
                            >
                              削除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

        </div>
      )}

      {/* --- タブ内容4: Characterテンプレート管理 --- */}
      {activeTab === 'templates' && (
        <CharacterTemplatesAdmin
          embedded
          initialCharacterFilter={templateCharacterFilter}
        />
      )}

      {/* --- 大会タイトル追加・編集用モーダル --- */}
      {isChampModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto w-full p-6 shadow-2xl text-slate-100">
            <div className="flex justify-between items-center pb-4 border-b border-slate-800 mb-6">
              <h3 className="text-lg font-bold text-slate-200">
                {champModalMode === 'create' ? '🏆 新規大会タイトル登録' : '🏆 大会タイトル情報編集'}
              </h3>
              <button
                onClick={() => setIsChampModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 transition text-xl font-bold"
              >
                ×
              </button>
            </div>

            {modalError && (
              <div className="bg-red-950/50 border border-red-800 text-red-300 px-4 py-3 rounded-lg text-sm mb-4">
                {modalError}
              </div>
            )}

            <form onSubmit={handleChampSubmit} className="space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-300 mb-1.5">大会タイトル名称 *</label>
                <input
                  type="text"
                  required
                  value={formChampName}
                  onChange={(e) => setFormChampName(e.target.value)}
                  placeholder="例: 第1回 アリーナ記念大会"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500 transition"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-300 mb-1.5">開催日{resultOnlyTitle ? "" : " *"}</label>
                <input
                  type="date"
                  required={!resultOnlyTitle}
                  value={formChampDate}
                  onChange={(e) => setFormChampDate(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2 text-sm text-slate-100 focus:outline-none focus:border-indigo-500 transition"
                />
              </div>

              <label className="block text-sm font-semibold text-slate-300">
                {t("titleSettings.order")}
                <input type="number" step="1" value={formChampOrder} onChange={event=>setFormChampOrder(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2 text-sm" />
                <span className="mt-1 block text-xs text-slate-400">{t("titleSettings.orderHint")}</span>
              </label>
              <fieldset className="space-y-3 rounded-lg border border-slate-700 p-4">
                <legend className="px-1 text-sm font-semibold">{t("titleSettings.heading")}</legend>
                <label className="flex items-start gap-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={arenaResultInputEnabled}
                    onChange={event => setFormArenaResultsEnabled(event.target.checked)}
                  />
                  {t("titleSettings.arenaTarget")}
                </label>
                <label className="block text-sm text-slate-300">
                  {t("titleSettings.legacyResultId")}
                  <input type="number" min="1" step="1" value={formArenaLegacyId} onChange={event => setFormArenaLegacyId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2 text-sm" />
                </label>
                {editingTitleSettings?.arena_result_legacy_tournament_ids?.length > 0 && <p className="text-xs text-slate-400">
                  {t("titleSettings.linkedResultIds", { ids: editingTitleSettings.arena_result_legacy_tournament_ids.join(", ") })}
                </p>}
                {TITLE_SETTINGS.map(key=><label key={key} className="flex items-start gap-2 text-sm text-slate-300">
                  <input type="checkbox" className="mt-1" checked={formTitleSettings[key]===true} ref={element=>{if(element)element.indeterminate=formTitleSettings[key]===null;}} onChange={event=>setFormTitleSettings(previous=>({...previous,[key]:event.target.checked}))}/>
                  <span>{t(titleSettingLabels[key])}{formTitleSettings[key]===null&&<span className="block text-amber-300">{t("titleSettings.resolveConflict")}</span>}</span>
                </label>)}
                <p className="text-xs text-slate-400">{t("titleSettings.scope")}</p>
                {Boolean(editingTitleSettings?.configuration_conflicts?.length)&&<div className="space-y-2 text-xs text-amber-300">
                  <p>{t("titleSettings.conflictNotice")}</p>
                  {editingTitleSettings.linked_tournaments.map((row:any)=><div key={row.id} className="rounded bg-slate-800 p-2">#{row.id} {row.title}<ul>{TITLE_SETTINGS.map(key=><li key={key}>{t(titleSettingLabels[key])}: {row[key]===null?"—":row[key]?"ON":"OFF"}</li>)}</ul></div>)}
                </div>}
                {!editingTitleSettings?.configuration_conflicts?.length&&Boolean(editingTitleSettings?.inherited_settings?.length)&&<p className="text-xs text-amber-300">{t("titleSettings.legacyNotice")}</p>}
              </fieldset>
              <DebutCharacterPicker selected={debutIds} onChange={setDebutIds} />
              {champModalMode === "edit" && !editingTitleSettings?.date && !formChampDate && (
                <button type="button" disabled={savingDebut} onClick={() => void saveLegacyDebutRoster()}
                  className="min-h-11 rounded-lg border border-slate-700 px-3 text-sm text-sky-200 disabled:opacity-50">
                  {t("seasonSummary.saveDebut")}
                </button>
              )}

              <div className="flex flex-wrap justify-end gap-3 pt-4 border-t border-slate-800 mt-6">
                <button
                  type="button"
                  onClick={() => setIsChampModalOpen(false)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium px-4 py-2 rounded-lg text-sm transition"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={savingChampionship}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium px-5 py-2 rounded-lg text-sm transition shadow-lg shadow-indigo-900/30 disabled:opacity-40"
                >
                  保存する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- キャラクター追加・編集用モーダル --- */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-lg w-full p-6 shadow-2xl text-slate-100 my-8">
            <div className="flex justify-between items-center pb-4 border-b border-slate-800 mb-6">
              <h3 className="text-lg font-bold text-slate-200">
                {modalMode === 'create' ? '➕ 新規キャラクター登録' : '📝 キャラクター情報編集'}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 transition text-xl font-bold"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleCharacterSubmit} className="space-y-5">
              {/* 名前 */}
              <div>
                <label className="block text-sm font-semibold text-slate-300 mb-1.5">キャラクター名 *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="例: レッドフード"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500 transition"
                />
              </div>

              {/* レア度 & クラス */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-1.5">レア度</label>
                  <select
                    value={formRarity}
                    onChange={(e) => setFormRarity(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 transition"
                  >
                    {rarities.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-1.5">クラス</label>
                  <select
                    value={formClassType}
                    onChange={(e) => setFormClassType(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 transition"
                  >
                    {classTypes.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 属性 & バースト段階 */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-1.5">属性 (コード)</label>
                  <select
                    value={formElement}
                    onChange={(e) => setFormElement(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 transition"
                  >
                    {elements.map((el) => (
                      <option key={el} value={el}>{el}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-1.5">バースト段階</label>
                  <select
                    value={formBurstPhase}
                    onChange={(e) => setFormBurstPhase(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 transition"
                  >
                    {burstPhases.map((b) => (
                      <option key={b} value={b}>{b === 'A' ? 'All (全段階)' : `I${'I'.repeat(parseInt(b) - 1)}`}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 製造会社 & 武器 */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-1.5">企業 (メーカー)</label>
                  <select
                    value={formManufacturer}
                    onChange={(e) => setFormManufacturer(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 transition"
                  >
                    {manufacturers.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-1.5">武器種</label>
                  <select
                    value={formWeapon}
                    onChange={(e) => setFormWeapon(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 transition"
                  >
                    {weapons.map((w) => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-800 bg-slate-950 px-4 py-3 text-sm font-semibold text-slate-200">
                <input
                  type="checkbox"
                  checked={formIsArenaRelevant}
                  onChange={(e) => setFormIsArenaRelevant(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
                アリーナ向けキャラクター
              </label>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-800 mt-6">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium px-4 py-2 rounded-lg text-sm transition"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium px-5 py-2 rounded-lg text-sm transition shadow-lg shadow-indigo-900/30"
                >
                  保存する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
