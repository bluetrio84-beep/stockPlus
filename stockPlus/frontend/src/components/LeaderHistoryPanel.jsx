import React, { useEffect, useState } from 'react';
import { getAuthHeader } from '../api/stockApi';
import { useNavigate } from 'react-router-dom';
import { History, Loader2, RefreshCw, GitCompare, ArrowUpRight, ArrowDownRight, Brain } from 'lucide-react';
import classNames from 'classnames';

const fmtSigned = (v, suffix = '') => {
  if (v === null || v === undefined) return '-';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}${suffix}`;
};

export default function LeaderHistoryPanel() {
  const navigate = useNavigate();
  const [mode, setMode] = useState('detail'); // 'detail' | 'replay' | 'contrib'
  const [data, setData] = useState({ runs: [], selectedRunAt: '', evalSummary: null, items: [], notice: '' });
  const [selectedRun, setSelectedRun] = useState('');
  const [loading, setLoading] = useState(true);

  // 회차 비교 (리플레이)
  const [runA, setRunA] = useState('');
  const [runB, setRunB] = useState('');
  const [replay, setReplay] = useState({ entered: [], dropped: [], compared: [], summaryA: null, summaryB: null });
  const [replayLoading, setReplayLoading] = useState(false);

  // AI 기여도 비교
  const [contrib, setContrib] = useState({ poolSize: 0, ruleTop10: [], aiTop10: [], lifted: [], pushedOut: [], liftedSummary: null, pushedSummary: null });
  const [contribLoading, setContribLoading] = useState(false);

  // 사유 전체 보기 풍선/모달
  const [reasonModal, setReasonModal] = useState(null);
  const [hoverTip, setHoverTip] = useState(null);

  const showReasonTip = (e, row) => {
    if (!row?.reason) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const tipWidth = Math.min(360, window.innerWidth - 32);
    // 오른쪽 잘림 방지를 위해 셀 오른쪽보다 살짝 왼쪽으로 배치하고 화면 경계 내로 보정
    let left = rect.right - tipWidth - 24;
    if (left < 16) left = 16;
    if (left + tipWidth > window.innerWidth - 16) {
      left = window.innerWidth - tipWidth - 16;
    }
    const openAbove = rect.bottom + 150 > window.innerHeight;
    setHoverTip({
      row,
      left,
      top: openAbove ? rect.top - 8 : rect.bottom + 8,
      openAbove,
    });
  };

  const loadHistory = async (runAt = '') => {
    setLoading(true);
    try {
      const qs = runAt ? `?runAt=${encodeURIComponent(runAt)}&limit=50` : '?limit=50';
      const res = await fetch(`/api/admin/intelligence/leader-history${qs}`, { headers: getAuthHeader() });
      if (res.ok) {
        const json = await res.json();
        setData(json);
        if (!runAt && json.selectedRunAt) setSelectedRun(json.selectedRunAt);
        const runs = json.runs || [];
        if (runs.length >= 2 && !runA && !runB) {
          setRunB(runs[0].runAt);
          setRunA(runs[1].runAt);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const loadReplay = async (a = runA, b = runB) => {
    if (!a || !b) return;
    setReplayLoading(true);
    try {
      const res = await fetch(
        `/api/admin/intelligence/leader-replay?runA=${encodeURIComponent(a)}&runB=${encodeURIComponent(b)}`,
        { headers: getAuthHeader() }
      );
      if (res.ok) setReplay(await res.json());
    } finally {
      setReplayLoading(false);
    }
  };

  const loadContrib = async (r = selectedRun || data.selectedRunAt) => {
    setContribLoading(true);
    try {
      const qs = r ? `?runAt=${encodeURIComponent(r)}` : '';
      const res = await fetch(`/api/admin/intelligence/leader-ai-contrib${qs}`, { headers: getAuthHeader() });
      if (res.ok) setContrib(await res.json());
    } finally {
      setContribLoading(false);
    }
  };

  useEffect(() => {
    if (!hoverTip) return undefined;
    const clearTip = () => setHoverTip(null);
    window.addEventListener('scroll', clearTip, true);
    window.addEventListener('resize', clearTip);
    return () => {
      window.removeEventListener('scroll', clearTip, true);
      window.removeEventListener('resize', clearTip);
    };
  }, [hoverTip]);

  useEffect(() => {
    loadHistory(selectedRun);
  }, [selectedRun]);

  useEffect(() => {
    if (mode === 'replay' && runA && runB) loadReplay(runA, runB);
  }, [mode, runA, runB]);

  useEffect(() => {
    if (mode === 'contrib') loadContrib(selectedRun || data.selectedRunAt);
  }, [mode, selectedRun]);

  const activeMeta = (data.runs || []).find((r) => r.runAt === (selectedRun || data.selectedRunAt));
  const pct = (v) => (v != null ? Math.round(Number(v) * 100) : '-');
  const es = data.evalSummary;

  const statusBadge = (status) => {
    if (status === 'ENTER_TOP10') return <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[9px] font-black">신규진입</span>;
    if (status === 'DROP_TOP10') return <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-500/30 text-sky-300 text-[9px] font-black">TOP10이탈</span>;
    if (status === 'NEW') return <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-black">NEW</span>;
    if (status === 'OUT') return <span className="px-1.5 py-0.5 rounded bg-slate-500/20 text-slate-400 text-[9px] font-black">OUT</span>;
    return <span className="px-1.5 py-0.5 rounded bg-slate-700/40 text-slate-400 text-[9px] font-black">유지</span>;
  };

  return (
    <section className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-black text-[var(--theme-text)] flex items-center gap-2">
            <History size={18} className="text-cyan-400" /> 장중 추천 이력 & 리플레이
          </h2>
          <p className="text-[11px] font-bold text-slate-400 mt-0.5">
            평일 07:00 · 11:30 · 14:00 자동 누적 (순위·학습 버전·가중치·T+3 확정 종가 비교)
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-[var(--theme-bg)] p-1 rounded-xl border border-[var(--theme-border)] w-fit">
          <button
            onClick={() => setMode('detail')}
            className={classNames('px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1', mode === 'detail' ? 'bg-indigo-600 text-white' : 'text-slate-400')}
          >
            <History size={13} /> 회차 상세
          </button>
          <button
            onClick={() => setMode('replay')}
            className={classNames('px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1', mode === 'replay' ? 'bg-cyan-600 text-white' : 'text-slate-400')}
          >
            <GitCompare size={13} /> 회차 비교 (리플레이)
          </button>
          <button
            onClick={() => setMode('contrib')}
            className={classNames('px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1', mode === 'contrib' ? 'bg-rose-600 text-white' : 'text-slate-400')}
          >
            <Brain size={13} /> AI 기여도 비교
          </button>
        </div>
      </div>

      {data.modelHealth && data.modelHealth.ok === false && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <span>
            ⚠️ AI 모델 이상 감지: {data.modelHealth.flatModelWarning
              ? `4대 모델 점수 동일 폴백 (${data.modelHealth.flatCount}/${data.modelHealth.totalCount}종목 · 버전 ${data.modelHealth.modelVersion || '-'})`
              : (data.modelHealth.recentError || '모델 로드 오류 확인 필요')}
          </span>
          <span className="text-[10px] font-mono text-rose-300">수집기 로그 / /app/models 확인 권장</span>
        </div>
      )}

      {mode === 'detail' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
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
            {es && (
              <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                  T+3 채점 {es.evalCount}건 · 승률 {es.hitRate}% · 평균 {fmtSigned(es.avgRet, '%')}
                </span>
                {es.pendingCount > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300">
                    채점 대기 {es.pendingCount}건
                  </span>
                )}
              </div>
            )}
          </div>

          {activeMeta && (
            <div className="flex flex-wrap gap-2 text-[11px] font-bold">
              <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                모델 {activeMeta.modelVersion || '-'}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-500/15 border border-slate-500/30 text-slate-300">
                AI 비중 L:{pct(activeMeta.wLstm)}% / T:{pct(activeMeta.wTcn)}% / P:{pct(activeMeta.wPatch)}% / X:{pct(activeMeta.wXgb)}%
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300">
                3축 Q:{pct(activeMeta.wAlgo)}% / AI:{pct(activeMeta.wAi)}% / S:{pct(activeMeta.wSmart)}%
              </span>
            </div>
          )}

          {loading ? (
            <div className="py-14 flex items-center justify-center gap-2 text-slate-400 text-xs font-black">
              <Loader2 className="animate-spin" size={16} /> 장중 추천 이력 조회 중...
            </div>
          ) : (data.items || []).length === 0 ? (
            <div className="py-14 text-center text-xs font-bold text-slate-500 bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl">
              {data.notice || '아직 저장된 실행 이력이 없습니다. 다음 자동 산출(07:00 / 11:30 / 14:00)부터 누적됩니다.'}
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
                      <th className="px-3 py-2.5">L/T/P/X</th>
                      <th className="px-3 py-2.5">추천가</th>
                      <th className="px-3 py-2.5">T+3 종가</th>
                      <th className="px-3 py-2.5">T+3 수익</th>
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
                          {Number(row.lstmScore || 0).toFixed(0)}/{Number(row.tcnScore || 0).toFixed(0)}/{Number(row.patchScore || 0).toFixed(0)}/{Number(row.xgbScore || 0).toFixed(0)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[var(--theme-text)]">{Number(row.priceAtRecom || 0).toLocaleString()}</td>
                        <td className="px-3 py-2 font-mono text-slate-300">{row.t3Close ? Number(row.t3Close).toLocaleString() : '대기'}</td>
                        <td className={classNames('px-3 py-2 font-mono font-black', row.t3RetPct == null ? 'text-slate-500' : Number(row.t3RetPct) >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                          {row.t3RetPct == null ? '-' : `${Number(row.t3RetPct) >= 0 ? '+' : ''}${row.t3RetPct}%`}
                        </td>
                        <td
                          onMouseEnter={(e) => showReasonTip(e, row)}
                          onMouseLeave={() => setHoverTip(null)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setHoverTip(null);
                            setReasonModal(row);
                          }}
                          className="px-3 py-2 text-left text-[10px] text-slate-400 max-w-[220px] xl:max-w-[420px] truncate hover:text-indigo-300 underline decoration-dotted decoration-slate-600 cursor-pointer"
                        >
                          {row.reason || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : mode === 'replay' ? (
        /* 회차 비교 (리플레이) */
        <div className="space-y-4">
          {(data.runs || []).length < 2 ? (
            <div className="py-14 text-center text-xs font-bold text-slate-500 bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl">
              비교할 회차가 최소 2개 필요합니다. (평일 07:00 · 11:30 · 14:00 자동 누적 후 비교 가능)
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                <span className="text-slate-400">기준(A)</span>
                <select value={runA} onChange={(e) => setRunA(e.target.value)} className="bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-black rounded-xl px-3 py-1.5">
                  {(data.runs || []).map((r) => <option key={r.runAt} value={r.runAt}>{r.runAt} ({r.modelVersion})</option>)}
                </select>
                <span className="text-slate-500">→</span>
                <span className="text-slate-400">비교(B)</span>
                <select value={runB} onChange={(e) => setRunB(e.target.value)} className="bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-black rounded-xl px-3 py-1.5">
                  {(data.runs || []).map((r) => <option key={r.runAt} value={r.runAt}>{r.runAt} ({r.modelVersion})</option>)}
                </select>
              </div>

              {replayLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={16} /> 회차 변화 계산 중...</div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-rose-500/10 border border-rose-500/25 rounded-xl p-3 space-y-1.5">
                      <div className="text-[11px] font-black text-rose-300 flex items-center gap-1"><ArrowUpRight size={13} /> TOP 10 신규 진입 ({(replay.entered || []).length}종목)</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(replay.entered || []).length === 0 ? <span className="text-[11px] text-slate-500">없음</span> : replay.entered.map((e) => (
                          <span key={e.stockCode} className="px-2 py-0.5 rounded bg-[var(--theme-bg)] border border-rose-500/30 text-[10px] font-black text-rose-200">
                            #{e.rankB} {e.stockName} ({e.totalB})
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="bg-sky-500/10 border border-sky-500/25 rounded-xl p-3 space-y-1.5">
                      <div className="text-[11px] font-black text-sky-300 flex items-center gap-1"><ArrowDownRight size={13} /> TOP 10 이탈 ({(replay.dropped || []).length}종목)</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(replay.dropped || []).length === 0 ? <span className="text-[11px] text-slate-500">없음</span> : replay.dropped.map((d) => (
                          <span key={d.stockCode} className="px-2 py-0.5 rounded bg-[var(--theme-bg)] border border-sky-500/30 text-[10px] font-black text-sky-200">
                            #{d.rankA} {d.stockName} ({d.totalA})
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs font-bold">
                        <thead className="bg-[var(--theme-header)] text-slate-500 text-[10px] uppercase">
                          <tr>
                            <th className="px-3 py-2 text-left">상태</th>
                            <th className="px-3 py-2 text-left">종목</th>
                            <th className="px-3 py-2">순위 (A→B)</th>
                            <th className="px-3 py-2">총점 (A→B)</th>
                            <th className="px-3 py-2">규칙Δ</th>
                            <th className="px-3 py-2">AIΔ</th>
                            <th className="px-3 py-2">스마트Δ</th>
                            <th className="px-3 py-2">T+3 수익</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--theme-border)]/40">
                          {(replay.compared || []).map((row) => (
                            <tr key={row.stockCode} onClick={() => navigate(`/stock/${row.stockCode}`, { state: { stockName: row.stockName, fromLabel: '리플레이' } })} className="hover:bg-white/5 cursor-pointer">
                              <td className="px-3 py-2 text-left">{statusBadge(row.status)}</td>
                              <td className="px-3 py-2 text-left font-black text-[var(--theme-text)] whitespace-nowrap">{row.stockName}</td>
                              <td className="px-3 py-2 font-mono text-slate-300">
                                {row.rankA ?? '-'} → {row.rankB ?? '-'}
                                {row.rankDiff != null && row.rankDiff !== 0 && (
                                  <span className={classNames('ml-1 text-[10px]', row.rankDiff > 0 ? 'text-rose-400' : 'text-blue-400')}>
                                    ({row.rankDiff > 0 ? `▲${row.rankDiff}` : `▼${Math.abs(row.rankDiff)}`})
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono">
                                {row.totalA ?? '-'} → <b className="text-[var(--theme-text)]">{row.totalB ?? '-'}</b>
                                {row.totalDiff != null && (
                                  <span className={classNames('ml-1 text-[10px]', row.totalDiff >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                                    ({fmtSigned(row.totalDiff)})
                                  </span>
                                )}
                              </td>
                              <td className={classNames('px-3 py-2 font-mono', (row.algoDiff || 0) >= 0 ? 'text-slate-300' : 'text-blue-400')}>{fmtSigned(row.algoDiff)}</td>
                              <td className={classNames('px-3 py-2 font-mono', (row.aiDiff || 0) >= 0 ? 'text-indigo-300' : 'text-blue-400')}>{fmtSigned(row.aiDiff)}</td>
                              <td className={classNames('px-3 py-2 font-mono', (row.smartDiff || 0) >= 0 ? 'text-emerald-300' : 'text-blue-400')}>{fmtSigned(row.smartDiff)}</td>
                              <td className={classNames('px-3 py-2 font-mono font-black', row.t3RetPct == null ? 'text-slate-500' : Number(row.t3RetPct) >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                                {row.t3RetPct == null ? '-' : `${Number(row.t3RetPct) >= 0 ? '+' : ''}${row.t3RetPct}%`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      ) : (
        /* AI 기여도 비교 (같은 회차·후보군: 규칙+스마트머니 vs 현재 AI포함) */
        <div className="space-y-4">
          {contrib.rollingSummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-bold">
              <span className="text-slate-300">
                최근 누적 비교 ({contrib.rollingSummary.gradedRuns || 0} / {contrib.rollingSummary.sampleRuns || 0}회차 채점 완료)
              </span>
              {contrib.rollingSummary.ruleAvgRet != null && contrib.rollingSummary.aiAvgRet != null ? (
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="text-slate-300">규칙+S <b className={contrib.rollingSummary.ruleAvgRet >= 0 ? 'text-rose-400' : 'text-blue-400'}>{fmtSigned(contrib.rollingSummary.ruleAvgRet, '%')}</b> ({contrib.rollingSummary.gradedRuleCount}건)</span>
                  <span className="text-slate-500">vs</span>
                  <span className="text-indigo-300">AI포함 <b className={contrib.rollingSummary.aiAvgRet >= 0 ? 'text-rose-400' : 'text-blue-400'}>{fmtSigned(contrib.rollingSummary.aiAvgRet, '%')}</b> ({contrib.rollingSummary.gradedAiCount}건)</span>
                  <span className={classNames('px-2 py-0.5 rounded-md border text-[10px]', contrib.rollingSummary.diffPct >= 0 ? 'bg-rose-500/15 border-rose-500/30 text-rose-300' : 'bg-sky-500/15 border-sky-500/30 text-sky-300')}>
                    AI 기여 {fmtSigned(contrib.rollingSummary.diffPct, '%p')}
                  </span>
                </div>
              ) : (
                <span className="text-[11px] text-amber-300">T+3 확정 채점 대기 중 (연말 휴장 후 1/4~1/5부터 자동 누적)</span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <div className="flex items-center gap-2">
              <span className="text-slate-400">분석 회차</span>
              <select value={selectedRun || data.selectedRunAt || ''} onChange={(e) => setSelectedRun(e.target.value)} className="bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-black rounded-xl px-3 py-1.5">
                {(data.runs || []).map((r) => <option key={r.runAt} value={r.runAt}>{r.runAt} ({r.modelVersion})</option>)}
              </select>
            </div>
            <span className="text-[11px] text-slate-400">
              {contrib.exactPreFilter ? 'AI 필터 전 전체 후보군 기준' : '저장 목록 기반(구 회차)'} · 규칙 {contrib.wAlgoNormPct ?? 66.7}% : 스마트머니 {contrib.wSmartNormPct ?? 33.3}%
            </span>
          </div>

          {contribLoading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={16} /> AI 기여도 비교 중...</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-rose-500/10 border border-rose-500/25 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black text-rose-300">
                    <span>AI가 끌어올린 TOP 10 ({(contrib.lifted || []).length}종목)</span>
                    {contrib.liftedSummary?.evalCount > 0 && <span>T+3 평균 {fmtSigned(contrib.liftedSummary.avgRet, '%')}</span>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(contrib.lifted || []).length === 0 ? <span className="text-[11px] text-slate-500">변동 없음 (두 순위 TOP 10 일치)</span> : contrib.lifted.map((x) => (
                      <span key={x.stockCode} className="px-2 py-0.5 rounded bg-[var(--theme-bg)] border border-rose-500/30 text-[10px] font-black text-rose-200">
                        #{x.rankNo} {x.stockName} (AI {Number(x.ensembleScore || 0).toFixed(0)})
                      </span>
                    ))}
                  </div>
                </div>
                <div className="bg-sky-500/10 border border-sky-500/25 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-black text-sky-300">
                    <span>AI가 밀어낸 TOP 10 ({(contrib.pushedOut || []).length}종목)</span>
                    {contrib.pushedSummary?.evalCount > 0 && <span>T+3 평균 {fmtSigned(contrib.pushedSummary.avgRet, '%')}</span>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(contrib.pushedOut || []).length === 0 ? <span className="text-[11px] text-slate-500">변동 없음 (두 순위 TOP 10 일치)</span> : contrib.pushedOut.map((x) => (
                      <span key={x.stockCode} className="px-2 py-0.5 rounded bg-[var(--theme-bg)] border border-sky-500/30 text-[10px] font-black text-sky-200">
                        규칙#{x.ruleRank} {x.stockName} (AI {Number(x.ensembleScore || 0).toFixed(0)})
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[var(--theme-header)] text-xs font-black text-slate-300">규칙 + 스마트머니 TOP 10 (AI 제외)</div>
                  <table className="w-full text-right text-xs font-bold">
                    <thead className="text-[10px] text-slate-500 border-b border-[var(--theme-border)]/40">
                      <tr><th className="px-2.5 py-2 text-center">#</th><th className="px-2.5 py-2 text-left">종목</th><th className="px-2.5 py-2">규칙+S</th><th className="px-2.5 py-2">AI</th><th className="px-2.5 py-2">T+3</th></tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--theme-border)]/30">
                      {(contrib.ruleTop10 || []).map((r) => (
                        <tr key={r.stockCode} className={contrib.pushedOut?.some((p) => p.stockCode === r.stockCode) ? 'bg-sky-500/10' : ''}>
                          <td className="px-2.5 py-1.5 text-center font-mono text-slate-400">{r.ruleRank}</td>
                          <td className="px-2.5 py-1.5 text-left font-black text-[var(--theme-text)]">{r.stockName}</td>
                          <td className="px-2.5 py-1.5 font-mono text-slate-300">{r.ruleScore}</td>
                          <td className="px-2.5 py-1.5 font-mono text-indigo-300">{Number(r.ensembleScore || 0).toFixed(1)}</td>
                          <td className="px-2.5 py-1.5 font-mono">{r.t3RetPct == null ? '-' : `${Number(r.t3RetPct) >= 0 ? '+' : ''}${r.t3RetPct}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[var(--theme-header)] text-xs font-black text-rose-300">현재 AI 포함 TOP 10 (실전 기준)</div>
                  <table className="w-full text-right text-xs font-bold">
                    <thead className="text-[10px] text-slate-500 border-b border-[var(--theme-border)]/40">
                      <tr><th className="px-2.5 py-2 text-center">#</th><th className="px-2.5 py-2 text-left">종목</th><th className="px-2.5 py-2">총점</th><th className="px-2.5 py-2">AI</th><th className="px-2.5 py-2">T+3</th></tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--theme-border)]/30">
                      {(contrib.aiTop10 || []).map((a) => (
                        <tr key={a.stockCode} className={contrib.lifted?.some((l) => l.stockCode === a.stockCode) ? 'bg-rose-500/10' : ''}>
                          <td className="px-2.5 py-1.5 text-center font-mono text-slate-400">{a.rankNo}</td>
                          <td className="px-2.5 py-1.5 text-left font-black text-[var(--theme-text)]">{a.stockName}</td>
                          <td className="px-2.5 py-1.5 font-mono text-rose-300">{Number(a.totalScore || 0).toFixed(1)}</td>
                          <td className="px-2.5 py-1.5 font-mono text-indigo-300">{Number(a.ensembleScore || 0).toFixed(1)}</td>
                          <td className="px-2.5 py-1.5 font-mono">{a.t3RetPct == null ? '-' : `${Number(a.t3RetPct) >= 0 ? '+' : ''}${a.t3RetPct}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {hoverTip && (
        <div
          style={{
            left: `${hoverTip.left}px`,
            top: `${hoverTip.top}px`,
            transform: hoverTip.openAbove ? 'translateY(-100%)' : 'none',
          }}
          className="fixed z-[110] pointer-events-none w-[360px] max-w-[calc(100vw-32px)] rounded-xl border border-indigo-400/35 bg-slate-900/95 backdrop-blur-md p-3 shadow-[0_14px_36px_rgba(0,0,0,0.6)] space-y-2 transition-opacity duration-150"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-700/60 pb-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                #{hoverTip.row.rankNo}
              </span>
              <span className="text-xs font-black text-white truncate">
                {hoverTip.row.stockName}
              </span>
              <span className="text-[10px] font-mono font-black text-rose-400">
                {Number(hoverTip.row.totalScore || 0).toFixed(1)}점
              </span>
            </div>
            <span className="text-[9px] font-bold text-slate-400 whitespace-nowrap">클릭 시 고정</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {String(hoverTip.row.reason || '-')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((tag, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-400/25 text-[10px] font-bold text-indigo-100 leading-relaxed"
                >
                  {tag}
                </span>
              ))}
          </div>
        </div>
      )}

      {reasonModal && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={() => setReasonModal(null)}>
          <div className="w-full max-w-md bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 shadow-2xl space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <div className="font-black text-sm text-[var(--theme-text)]">
                #{reasonModal.rankNo} {reasonModal.stockName}
                <span className="ml-1.5 text-[11px] font-mono text-slate-500">{reasonModal.stockCode}</span>
                <span className="ml-2 text-xs font-mono text-rose-400">{Number(reasonModal.totalScore || 0).toFixed(1)}점</span>
              </div>
              <button onClick={() => setReasonModal(null)} className="px-2 py-0.5 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[11px] font-black text-slate-400 hover:text-white">
                닫기
              </button>
            </div>
            <div className="text-[11px] font-bold text-slate-400">추천 사유 전체</div>
            <div className="flex flex-wrap gap-1.5 bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
              {String(reasonModal.reason || '-')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((tag, idx) => (
                  <span key={idx} className="px-2 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/25 text-[11px] font-bold text-indigo-200">
                    {tag}
                  </span>
                ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
