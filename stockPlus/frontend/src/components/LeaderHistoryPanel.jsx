import React, { useEffect, useState } from 'react';
import { getAuthHeader } from '../api/stockApi';
import { useNavigate } from 'react-router-dom';
import { History, Loader2, RefreshCw } from 'lucide-react';
import classNames from 'classnames';

export default function LeaderHistoryPanel() {
  const navigate = useNavigate();
  const [data, setData] = useState({ runs: [], selectedRunAt: '', items: [], notice: '' });
  const [selectedRun, setSelectedRun] = useState('');
  const [loading, setLoading] = useState(true);

  const loadHistory = async (runAt = '') => {
    setLoading(true);
    try {
      const qs = runAt ? `?runAt=${encodeURIComponent(runAt)}&limit=50` : '?limit=50';
      const res = await fetch(`/api/admin/intelligence/leader-history${qs}`, { headers: getAuthHeader() });
      if (res.ok) {
        const json = await res.json();
        setData(json);
        if (!runAt && json.selectedRunAt) setSelectedRun(json.selectedRunAt);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory(selectedRun);
  }, [selectedRun]);

  const activeMeta = (data.runs || []).find((r) => r.runAt === (selectedRun || data.selectedRunAt));
  const pct = (v) => (v != null ? Math.round(Number(v) * 100) : '-');

  return (
    <section className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-black text-[var(--theme-text)] flex items-center gap-2">
            <History size={18} className="text-cyan-400" /> 장중 추천 실행 이력 (`ai_next_leaders_history`)
          </h2>
          <p className="text-[11px] font-bold text-slate-400 mt-0.5">
            덮어쓰기 없이 매 실행마다 순위·모델 버전·가중치·3축 점수를 누적 저장합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedRun || data.selectedRunAt || ''}
            onChange={(e) => setSelectedRun(e.target.value)}
            className="bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-black rounded-xl px-3 py-1.5"
          >
            {(data.runs || []).map((r) => (
              <option key={r.runAt} value={r.runAt}>
                {r.runAt} ({r.cnt}종목 · {r.modelVersion})
              </option>
            ))}
          </select>
          <button
            onClick={() => loadHistory(selectedRun)}
            className="p-2 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {activeMeta && (
        <div className="flex flex-wrap gap-2 text-[11px] font-bold">
          <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
            모델 {activeMeta.modelVersion || '-'}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-500/15 border border-slate-500/30 text-slate-300">
            AI 내부 비중 L:{pct(activeMeta.wLstm)}% / T:{pct(activeMeta.wTcn)}% / P:{pct(activeMeta.wPatch)}% / X:{pct(activeMeta.wXgb)}%
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
            3축 비중 Q:{pct(activeMeta.wAlgo)}% / AI:{pct(activeMeta.wAi)}% / S:{pct(activeMeta.wSmart)}%
          </span>
        </div>
      )}

      {loading ? (
        <div className="py-14 flex items-center justify-center gap-2 text-slate-400 text-xs font-black">
          <Loader2 className="animate-spin" size={16} /> 장중 추천 이력 조회 중...
        </div>
      ) : (data.items || []).length === 0 ? (
        <div className="py-14 text-center text-xs font-bold text-slate-500 bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl">
          {data.notice || '아직 저장된 실행 이력이 없습니다. 다음 Next-Leaders 실행 시점부터 자동 누적됩니다.'}
        </div>
      ) : (
        <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs font-bold">
              <thead className="bg-[var(--theme-header)] text-slate-500 text-[10px] uppercase">
                <tr>
                  <th className="px-3 py-2.5 text-center">#</th>
                  <th className="px-3 py-2.5 text-left">종목</th>
                  <th className="px-3 py-2.5">총점</th>
                  <th className="px-3 py-2.5">규칙(Q)</th>
                  <th className="px-3 py-2.5">AI</th>
                  <th className="px-3 py-2.5">스마트머니</th>
                  <th className="px-3 py-2.5">L / T / P / X</th>
                  <th className="px-3 py-2.5">추천가</th>
                  <th className="px-3 py-2.5 text-left">사유</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--theme-border)]/40">
                {(data.items || []).map((row) => (
                  <tr
                    key={`${row.rankNo}-${row.stockCode}`}
                    onClick={() => navigate(`/stock/${row.stockCode}`, { state: { stockName: row.stockName, fromLabel: '추천이력' } })}
                    className="hover:bg-white/5 cursor-pointer"
                  >
                    <td className="px-3 py-2 text-center font-mono text-slate-400">{row.rankNo}</td>
                    <td className="px-3 py-2 text-left font-black text-[var(--theme-text)] whitespace-nowrap">
                      {row.stockName}
                      {row.isTop10 === 'Y' && <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[9px]">TOP10</span>}
                      <span className="ml-1.5 text-[10px] text-slate-500 font-mono">{row.stockCode}</span>
                    </td>
                    <td className={classNames('px-3 py-2 font-mono font-black', Number(row.totalScore) >= 65 ? 'text-rose-400' : 'text-[var(--theme-text)]')}>
                      {Number(row.totalScore || 0).toFixed(1)}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-300">{Number(row.algoScore || 0).toFixed(1)}</td>
                    <td className="px-3 py-2 font-mono text-indigo-300">{Number(row.ensembleScore || 0).toFixed(1)}</td>
                    <td className="px-3 py-2 font-mono text-emerald-300">{Number(row.smartScore || 0).toFixed(1)}</td>
                    <td className="px-3 py-2 font-mono text-[10px] text-slate-400 whitespace-nowrap">
                      {Number(row.lstmScore || 0).toFixed(0)} / {Number(row.tcnScore || 0).toFixed(0)} / {Number(row.patchScore || 0).toFixed(0)} / {Number(row.xgbScore || 0).toFixed(0)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[var(--theme-text)]">{Number(row.priceAtRecom || 0).toLocaleString()}</td>
                    <td className="px-3 py-2 text-left text-[10px] text-slate-400 max-w-[260px] truncate">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
