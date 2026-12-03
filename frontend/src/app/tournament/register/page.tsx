'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../../../context/AuthContext';

function RegisterForm() {
  const { user, token, isLoading, apiFetch } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryChampionshipId = searchParams.get('championship_id');

  const [championships, setChampionships] = useState<any[]>([]);
  const [selectedChampionshipId, setSelectedChampionshipId] = useState('');
  const [stage, setStage] = useState('決勝');
  const [winnerTeam, setWinnerTeam] = useState('');
  const [loserTeam, setLoserTeam] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // ログインしていない場合はログイン画面にリダイレクト
  useEffect(() => {
    if (!isLoading && !token) {
      router.push('/secret-login');
    }
  }, [isLoading, token, router]);

  // 大会一覧をAPIからロード
  useEffect(() => {
    fetch('/api/championships')
      .then(res => {
        if (res.ok) return res.json();
        throw new Error();
      })
      .then(data => {
        setChampionships(data);
        if (queryChampionshipId) {
          setSelectedChampionshipId(queryChampionshipId);
        } else if (data.length > 0) {
          setSelectedChampionshipId(data[0].id.toString());
        }
      })
      .catch(() => {});
  }, [queryChampionshipId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);

    if (!selectedChampionshipId) {
      setError('登録対象の大会を選択してください。');
      setSubmitting(false);
      return;
    }

    if (winnerTeam === loserTeam) {
      setError('勝利チームと敗北チームは異なるチームである必要があります。');
      setSubmitting(false);
      return;
    }

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

    try {
      const response = await apiFetch(`${apiUrl}/api/tournaments`, {
        method: 'POST',
        body: JSON.stringify({
          name: '', // バックエンドでchampionship_idから自動付与されるためダミー
          stage,
          winner_team: winnerTeam,
          loser_team: loserTeam,
          championship_id: parseInt(selectedChampionshipId),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || '登録に失敗しました。');
      }

      setSuccess('大会データを登録しました！遷移します...');
      setTimeout(() => {
        router.push(`/tournament/${data.id}`);
      }, 2000);
    } catch (err: any) {
      setError(err.message || '登録中にエラーが発生しました。');
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading || !token) {
    return (
      <div role="status" className="grid min-h-[50vh] place-content-center gap-3 text-subtle">
        <div className="mx-auto size-8 animate-spin rounded-full border-2 border-focus border-t-transparent"></div>
        <p>認証チェック中...</p>
      </div>
    );
  }

  return (
    <main className="mx-auto max-w-[600px] px-4 py-6">
      <div className="rounded-xl border border-line bg-surface p-5 text-content">
        <h1 style={{ fontSize: '1.8rem', marginBottom: '10px', textAlign: 'center' }}>
          📝 大会データの新規登録
        </h1>
        <p className="mb-7 text-center text-subtle">
          対戦結果を入力してください。登録したデータは即座にダッシュボードに反映されます。
        </p>

        {error && <div role="alert" className="mb-4 rounded-lg border border-danger bg-danger-surface/60 p-3 text-danger-bright">{error}</div>}
        {success && <div role="status" className="mb-4 rounded-lg border border-success bg-success-surface/60 p-3 text-success-bright">{success}</div>}

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-1">
            <label className="block text-sm font-semibold text-muted" htmlFor="championshipId">
              対象の大会名称 (※表記ゆれ防止のため選択式)
            </label>
            <select
              id="championshipId"
              className="theme-field w-full px-3 py-2 disabled:opacity-50"
              value={selectedChampionshipId}
              onChange={(e) => setSelectedChampionshipId(e.target.value)}
              required
              disabled={!!queryChampionshipId} // URLから遷移した場合は固定
            >
              <option value="" disabled>-- 大会タイトルを選択してください --</option>
              {championships.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-sm font-semibold text-muted" htmlFor="stage">
              大会ステージ
            </label>
            <select
              id="stage"
              className="theme-field w-full px-3 py-2"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
              required
            >
              <option value="予選">予選</option>
              <option value="準々決勝">準々決勝</option>
              <option value="準決勝">準決勝</option>
              <option value="決勝">決勝</option>
              <option value="Best 16">Best 16</option>
              <option value="Best 8">Best 8</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-5">
            <div>
              <label className="mb-1 block text-sm font-semibold text-muted" htmlFor="winnerTeam">
                🏆 勝利チーム / 選手
              </label>
              <input
                id="winnerTeam"
                type="text"
                className="theme-field w-full px-3 py-2"
                placeholder="勝利チーム名"
                value={winnerTeam}
                onChange={(e) => setWinnerTeam(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-muted" htmlFor="loserTeam">
                💀 敗北チーム / 選手
              </label>
              <input
                id="loserTeam"
                type="text"
                className="theme-field w-full px-3 py-2"
                placeholder="敗北チーム名"
                value={loserTeam}
                onChange={(e) => setLoserTeam(e.target.value)}
                required
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '15px', marginTop: '30px' }}>
            <button
              type="button"
              className="theme-secondary control-focus"
              style={{ flex: 1, padding: '12px' }}
              onClick={() => {
                router.push('/tournaments/manage');
              }}
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="control-focus rounded-lg bg-action font-semibold text-on-action hover:bg-action-hover disabled:opacity-50"
              style={{ flex: 2, padding: '12px' }}
              disabled={submitting}
            >
              {submitting ? '登録中...' : 'データを登録する'}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

export default function RegisterTournamentPage() {
  return (
    <Suspense fallback={
      <div role="status" className="grid min-h-[50vh] place-content-center gap-3 text-subtle">
        <div className="mx-auto size-8 animate-spin rounded-full border-2 border-focus border-t-transparent"></div>
        <p>読み込み中...</p>
      </div>
    }>
      <RegisterForm />
    </Suspense>
  );
}
