import React, { useEffect, useState, useCallback } from 'react';
import { Award, Bot, Brain, RefreshCw, TrendingUp, BarChart3, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell, ReferenceLine } from 'recharts';
import { fetchAiPerformanceReport, fetchKisDailyHistory } from '../api/stockApi';
import RecoVsActualPanel from './RecoVsActualPanel';
import LeaderHistoryPanel from './LeaderHistoryPanel';
import AiOpsStatusPanel from './AiOpsStatusPanel';
import classNames from 'classnames';

const fmtWon = (v) => `${Math.round(Number(v) || 0).toLocaleString()}원`;

const AdminAiPerformanceReport = () => {
    const [activeTab, setActiveTab] = useState('ops'); // 'ops' | 'report' | 'compare' | 'history'
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [kisDailyPage, setKisDailyPage] = useState(1);
    const KIS_DAILY_PAGE_SIZE = 5;

    const todayIso = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const defaultStartIso = new Date(Date.now() + 9 * 3600 * 1000 - 30 * 86400 * 1000).toISOString().slice(0, 10);
    const [dailyStartDate, setDailyStartDate] = useState(defaultStartIso);
    const [dailyEndDate, setDailyEndDate] = useState(todayIso);
    const [customDailyList, setCustomDailyList] = useState(null);
    const [dailyLoading, setDailyLoading] = useState(false);

    const loadKisDailyRange = useCallback(async (s = dailyStartDate, e = dailyEndDate) => {
        setDailyLoading(true);
        try {
            const list = await fetchKisDailyHistory(s, e);
            if (Array.isArray(list)) {
                setCustomDailyList(list);
                setKisDailyPage(1);
            }
        } catch (err) {
            console.error('Failed to load KIS daily range:', err);
        } finally {
            setDailyLoading(false);
        }
    }, [dailyStartDate, dailyEndDate]);

    const loadReport = useCallback(async () => {
        setLoading(true);
        try {
            const data = await fetchAiPerformanceReport();
            if (data) {
                setReport(data);
                setKisDailyPage(1);
            }
        } catch (e) {
            console.error('Failed to load AI performance report:', e);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadReport();
    }, [loadReport]);

    const ms = report?.modelSummary || {};
    const kt = report?.kisTradeStats || {};
    const trend = Array.isArray(report?.dailyModelTrend) ? report.dailyModelTrend : [];
    const kisDaily = Array.isArray(customDailyList)
        ? customDailyList
        : (Array.isArray(report?.kisDailyList) ? report.kisDailyList : []);
    const kisDailyAsc = [...kisDaily].map(d => ({ ...d, dt: d.dt || (d.tradeDate ? d.tradeDate.slice(5).replace('-', '.') : '') })).reverse();
    const kisDailyTotalPages = Math.max(1, Math.ceil(kisDaily.length / KIS_DAILY_PAGE_SIZE));
    const pagedKisDaily = kisDaily.slice((kisDailyPage - 1) * KIS_DAILY_PAGE_SIZE, kisDailyPage * KIS_DAILY_PAGE_SIZE);
    const kisStrategyStats = Array.isArray(report?.kisStrategyStats) ? report.kisStrategyStats : [];

    const hitCount = Number(ms.hitCount || 0);
    const missCount = Number(ms.missCount || 0);
    const evaluatedCount = hitCount + missCount;
    const hitRatePct = evaluatedCount > 0 ? ((hitCount / evaluatedCount) * 100).toFixed(1) : '-';

    const winCount = Number(kt.winCount || 0);
    const lossCount = Number(kt.lossCount || 0);
    const settledCount = winCount + lossCount;
    const kisWinRate = settledCount > 0 ? ((winCount / settledCount) * 100).toFixed(1) : '-';
    const realizedPnl = Number(kt.totalRealizedPnl || 0);
    const latestKis = (Array.isArray(report?.kisDailyList) && report.kisDailyList.length > 0)
        ? report.kisDailyList[0]
        : (kisDaily.length > 0 ? kisDaily[0] : null);
    const actualAccountPnl = (latestKis && Number(latestKis.totalAssets || 0) > 0)
        ? Math.round(Number(latestKis.totalAssets) - 100_000_000)
        : realizedPnl;
    const actualCumPct = (latestKis && latestKis.cumReturnRate !== undefined && latestKis.cumReturnRate !== null)
        ? Number(latestKis.cumReturnRate).toFixed(2)
        : null;

    const models = [
        { name: 'PatchTST (시계열 트랜스포머)', score: Number(ms.avgPatchtst || 0), color: 'bg-indigo-500' },
        { name: 'LSTM (순환 신경망)', score: Number(ms.avgLstm || 0), color: 'bg-cyan-500' },
        { name: 'TCN (시간 합성곱)', score: Number(ms.avgTcn || 0), color: 'bg-emerald-500' },
        { name: 'XGBoost (앙상블 트리)', score: Number(ms.avgXgb || 0), color: 'bg-amber-500' },
        { name: '스마트머니 (기관·외인 수급)', score: Number(ms.avgSmartMoney || 0), color: 'bg-rose-500' },
    ];

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-[var(--theme-bg)] text-[var(--theme-text)] p-4 sm:p-6">
            <div className="w-full max-w-[1720px] mx-auto space-y-6">
                {/* 헤더 */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg">
                    <div>
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 mb-1.5">
                            <Brain size={12} />
                            AI MODEL & TRADING PERFORMANCE
                        </div>
                        <h1 className="text-xl sm:text-2xl font-black tracking-tight">AI 성과 리포트</h1>
                        <p className="text-xs text-slate-400 mt-0.5">
                            딥러닝 4대 모델(LSTM·TCN·PatchTST·XGBoost) 적중률 및 KIS 모의투자 실전 성적표
                        </p>
                    </div>
                    <button
                        onClick={loadReport}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] hover:border-indigo-500 text-xs font-bold transition-all self-start sm:self-auto"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                        새로고침
                    </button>
                </div>

                {/* 탭 전환: 오늘의 AI 운영 / 모델 · 모의투자 리포트 / 추천 vs 실체결 대조 / 장중 추천 이력 */}
                <div className="flex bg-[var(--theme-header)] p-1 rounded-xl border border-[var(--theme-border)] shadow-sm w-fit overflow-x-auto max-w-full">
                    {[
                        { id: 'ops', label: '오늘의 AI 운영' },
                        { id: 'report', label: '모델 · 모의투자 리포트' },
                        { id: 'compare', label: '추천 vs 실체결 대조' },
                        { id: 'history', label: '장중 추천 이력' },
                    ].map((t) => (
                        <button
                            key={t.id}
                            onClick={() => setActiveTab(t.id)}
                            className={classNames(
                                'px-4 py-2 rounded-lg text-xs font-black transition-all whitespace-nowrap',
                                activeTab === t.id ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-[var(--theme-text)]'
                            )}
                        >
                            {t.label}
                        </button>
                    ))}
                </div>

                {activeTab === 'ops' ? (
                    <AiOpsStatusPanel />
                ) : activeTab === 'compare' ? (
                    <RecoVsActualPanel />
                ) : activeTab === 'history' ? (
                    <LeaderHistoryPanel />
                ) : (
                <>
                {/* 상단 KPI 4종 */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>업종 AI 7일 적중률</span>
                            <TrendingUp size={14} className="text-emerald-400" />
                        </div>
                        <div className="text-2xl font-black tabular-nums text-emerald-400">
                            {Number(report?.industryHitRate || 0).toFixed(1)}%
                        </div>
                        <div className="text-[11px] text-slate-500">BUY 시그널 업종 상승 비율</div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>주도주 3일 검증 적중률</span>
                            <Award size={14} className="text-amber-400" />
                        </div>
                        <div className="text-2xl font-black tabular-nums">
                            {hitRatePct === '-' ? '집계 중' : `${hitRatePct}%`}
                        </div>
                        <div className="text-[11px] text-slate-500">
                            HIT {hitCount} · MISS {missCount} · 대기 {Number(ms.pendingCount || 0)}
                        </div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>KIS 모의투자 매매 승률</span>
                            <Bot size={14} className="text-indigo-400" />
                        </div>
                        <div className="text-2xl font-black tabular-nums text-indigo-400">
                            {kisWinRate === '-' ? '청산 대기' : `${kisWinRate}%`}
                        </div>
                        <div className="text-[11px] text-slate-500">
                            매수 {Number(kt.buyCount || 0)}회 · 익절 {winCount} · 손절 {lossCount}
                        </div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>KIS 계좌 누적 손익</span>
                            <BarChart3 size={14} className="text-cyan-400" />
                        </div>
                        <div className={classNames(
                            'text-2xl font-black tabular-nums',
                            actualAccountPnl > 0 ? 'text-rose-400' : actualAccountPnl < 0 ? 'text-blue-400' : 'text-[var(--theme-text)]'
                        )}>
                            {actualAccountPnl > 0 ? '+' : ''}{fmtWon(actualAccountPnl)}
                            {actualCumPct !== null && (
                                <span className="text-xs font-bold ml-1.5 opacity-80">
                                    ({Number(actualCumPct) > 0 ? '+' : ''}{actualCumPct}%)
                                </span>
                            )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                            매매기록 합계 {realizedPnl > 0 ? '+' : ''}{fmtWon(realizedPnl)} · 3일 평균 {ms.avgReturn3d !== null && ms.avgReturn3d !== undefined ? `${Number(ms.avgReturn3d) >= 0 ? '+' : ''}${ms.avgReturn3d}%` : '집계 중'}
                        </div>
                    </div>
                </div>

                {/* 모델별 평균 점수 비교 + 일자별 추이 */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-5 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-5 space-y-4">
                        <h2 className="text-sm font-black flex items-center gap-2">
                            <Brain size={16} className="text-indigo-400" />
                            최근 30일 모델별 평균 신뢰 점수
                        </h2>
                        <div className="space-y-3.5">
                            {models.map((m) => (
                                <div key={m.name} className="space-y-1.5">
                                    <div className="flex justify-between text-xs font-bold">
                                        <span>{m.name}</span>
                                        <span className="tabular-nums text-[var(--theme-point)]">{m.score.toFixed(1)}점</span>
                                    </div>
                                    <div className="h-2.5 rounded-full bg-[var(--theme-bg)] overflow-hidden border border-[var(--theme-border)]/60">
                                        <div
                                            className={classNames('h-full rounded-full transition-all duration-500', m.color)}
                                            style={{ width: `${Math.min(100, Math.max(4, m.score))}%` }}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="lg:col-span-7 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--theme-border)] flex items-center justify-between">
                            <h2 className="text-sm font-black flex items-center gap-2">
                                <Clock size={15} className="text-cyan-400" />
                                최근 14일 AI 모델 일자별 점수 추이
                            </h2>
                            <span className="text-[11px] text-slate-400">{trend.length}일</span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                                <thead className="bg-[var(--theme-bg)]/50 text-slate-400 border-b border-[var(--theme-border)]">
                                    <tr>
                                        <th className="text-left px-3 py-2.5 font-semibold">일자</th>
                                        <th className="text-right px-2 py-2.5 font-semibold">전체</th>
                                        <th className="text-right px-2 py-2.5 font-semibold text-amber-400">65점↑</th>
                                        <th className="text-right px-2 py-2.5 font-semibold">종합</th>
                                        <th className="text-right px-2 py-2.5 font-semibold">PatchTST</th>
                                        <th className="text-right px-2 py-2.5 font-semibold">LSTM</th>
                                        <th className="text-right px-2 py-2.5 font-semibold">TCN</th>
                                        <th className="text-right px-2 py-2.5 font-semibold">스마트머니</th>
                                        <th className="text-right px-3 py-2.5 font-semibold">HIT/MISS</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--theme-border)] tabular-nums">
                                    {trend.length === 0 ? (
                                        <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">데이터가 없습니다.</td></tr>
                                    ) : (
                                        trend.map((t) => {
                                            const h = Number(t.hitCount || 0);
                                            const m = Number(t.missCount || 0);
                                            return (
                                                <tr key={t.dt} className="hover:bg-[var(--theme-bg)]/30">
                                                    <td className="px-3 py-2 font-mono font-bold">{t.dt}</td>
                                                    <td className="px-2 py-2 text-right text-slate-400">{t.cnt}</td>
                                                    <td className="px-2 py-2 text-right font-black text-amber-400">{t.ge65Count ?? 0}</td>
                                                    <td className="px-2 py-2 text-right font-black text-[var(--theme-point)]">{t.avgTotal}</td>
                                                    <td className="px-2 py-2 text-right">{t.avgPatchtst}</td>
                                                    <td className="px-2 py-2 text-right">{t.avgLstm}</td>
                                                    <td className="px-2 py-2 text-right">{t.avgTcn}</td>
                                                    <td className="px-2 py-2 text-right">{t.avgSmartMoney}</td>
                                                    <td className="px-3 py-2 text-right">
                                                        {(h + m) > 0 ? (
                                                            <span><span className="text-rose-400 font-bold">{h}</span>/<span className="text-blue-400 font-bold">{m}</span></span>
                                                        ) : (
                                                            <span className="text-slate-500">대기</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                {/* KIS 포트폴리오 자산 추이 & 전략별 실현손익 차트 */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4">
                        <div className="flex items-center justify-between mb-3">
                            <h2 className="text-sm font-black flex items-center gap-2">
                                <TrendingUp size={15} className="text-emerald-400" />
                                KIS 일별 총 평가자산 추이
                            </h2>
                            <span className="text-[11px] text-slate-400">최근 {kisDailyAsc.length}일</span>
                        </div>
                        {kisDailyAsc.length === 0 ? (
                            <div className="h-44 flex items-center justify-center text-xs text-slate-500">
                                누적된 일별 자산 데이터가 없습니다.
                            </div>
                        ) : (
                            <div className="h-44">
                                <ResponsiveContainer width="100%" height="100%">
                                    <AreaChart data={kisDailyAsc} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                                        <defs>
                                            <linearGradient id="kisAssetsGrad" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                                                <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                                        <XAxis dataKey="dt" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                                        <YAxis
                                            domain={['auto', 'auto']}
                                            tickFormatter={(v) => `${Math.round(v / 10000).toLocaleString()}만`}
                                            tick={{ fontSize: 10, fill: '#94a3b8' }}
                                            width={58}
                                        />
                                        <Tooltip
                                            formatter={(v) => [fmtWon(v), '총 평가자산']}
                                            contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: '11px', borderRadius: '10px' }}
                                        />
                                        <Area type="monotone" dataKey="totalAssets" stroke="#10b981" strokeWidth={2.2} fill="url(#kisAssetsGrad)" />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4">
                        <div className="flex items-center justify-between mb-3">
                            <h2 className="text-sm font-black flex items-center gap-2">
                                <BarChart3 size={15} className="text-indigo-400" />
                                전략별 실현손익 비교
                            </h2>
                            <span className="text-[11px] text-slate-400">청산 기준</span>
                        </div>
                        {kisStrategyStats.length === 0 ? (
                            <div className="h-44 flex items-center justify-center text-xs text-slate-500">
                                아직 청산(매도) 완료된 전략별 데이터가 없습니다.
                            </div>
                        ) : (
                            <div className="h-44">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={kisStrategyStats} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                                        <XAxis dataKey="strategy" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                                        <YAxis
                                            tickFormatter={(v) => `${Math.round(v / 10000).toLocaleString()}만`}
                                            tick={{ fontSize: 10, fill: '#94a3b8' }}
                                            width={50}
                                        />
                                        <ReferenceLine y={0} stroke="#475569" />
                                        <Tooltip
                                            formatter={(v, _name, item) => [`${fmtWon(v)} (${item?.payload?.sellCount || 0}건)`, '실현손익']}
                                            contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: '11px', borderRadius: '10px' }}
                                        />
                                        <Bar dataKey="realizedPnl" radius={[6, 6, 0, 0]}>
                                            {kisStrategyStats.map((entry, idx) => (
                                                <Cell key={idx} fill={Number(entry.realizedPnl || 0) >= 0 ? '#f43f5e' : '#3b82f6'} />
                                            ))}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>
                </div>

                {/* KIS 모의투자 일별 성적표 */}
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-[var(--theme-border)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
                        <div className="flex items-center justify-between gap-2">
                            <h2 className="text-sm font-black flex items-center gap-2">
                                <Bot size={15} className="text-emerald-400" />
                                KIS 모의투자 일별 성적표 요약 ({kisDaily.length}일)
                            </h2>
                            {kisDailyTotalPages > 1 && (
                                <div className="flex items-center gap-1.5 text-[11px]">
                                    <button
                                        type="button"
                                        disabled={kisDailyPage <= 1}
                                        onClick={() => setKisDailyPage(p => Math.max(1, p - 1))}
                                        className="px-2 py-1 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-bg)]/60 disabled:opacity-30 font-bold"
                                    >
                                        이전
                                    </button>
                                    <span className="font-mono font-bold text-slate-400 px-1">
                                        {kisDailyPage} / {kisDailyTotalPages}
                                    </span>
                                    <button
                                        type="button"
                                        disabled={kisDailyPage >= kisDailyTotalPages}
                                        onClick={() => setKisDailyPage(p => Math.min(kisDailyTotalPages, p + 1))}
                                        className="px-2 py-1 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-bg)]/60 disabled:opacity-30 font-bold"
                                    >
                                        다음
                                    </button>
                                </div>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {[7, 10, 15, 30].map((days) => (
                                <button
                                    key={days}
                                    type="button"
                                    onClick={() => {
                                        const s = new Date(Date.now() + 9 * 3600 * 1000 - days * 86400 * 1000).toISOString().slice(0, 10);
                                        const e = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
                                        setDailyStartDate(s);
                                        setDailyEndDate(e);
                                        loadKisDailyRange(s, e);
                                    }}
                                    className="px-2 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] hover:border-indigo-500 text-[11px] font-semibold"
                                >
                                    {days}일
                                </button>
                            ))}
                            <input
                                type="date"
                                value={dailyStartDate}
                                onChange={(e) => setDailyStartDate(e.target.value)}
                                className="px-2 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[11px]"
                            />
                            <span className="text-slate-500">~</span>
                            <input
                                type="date"
                                value={dailyEndDate}
                                onChange={(e) => setDailyEndDate(e.target.value)}
                                className="px-2 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[11px]"
                            />
                            <button
                                type="button"
                                onClick={() => loadKisDailyRange(dailyStartDate, dailyEndDate)}
                                disabled={dailyLoading}
                                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold disabled:opacity-50"
                            >
                                {dailyLoading ? '조회중...' : '조회'}
                            </button>
                        </div>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-[var(--theme-bg)]/50 text-slate-400 border-b border-[var(--theme-border)]">
                                <tr>
                                    <th className="text-left px-4 py-2.5 font-semibold">일자</th>
                                    <th className="text-right px-3 py-2.5 font-semibold">총 평가자산</th>
                                    <th className="text-right px-3 py-2.5 font-semibold">평가손익</th>
                                    <th className="text-right px-3 py-2.5 font-semibold">일일 증감</th>
                                    <th className="text-right px-4 py-2.5 font-semibold">누적 수익률</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--theme-border)] tabular-nums">
                                {pagedKisDaily.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                                            아직 누적된 KIS 일별 성적표가 없습니다. (장중 KIS 모의투자 조회 시 자동 기록)
                                        </td>
                                    </tr>
                                ) : (
                                    pagedKisDaily.map((d) => {
                                        const ep = Number(d.evalPnl || 0);
                                        const dp = Number(d.dailyPnl || 0);
                                        const dr = Number(d.dailyReturnRate || 0);
                                        const cr = Number(d.cumReturnRate || 0);
                                        return (
                                            <tr key={d.tradeDate || d.dt} className="hover:bg-[var(--theme-bg)]/30">
                                                <td className="px-4 py-2.5 font-mono font-bold">{d.tradeDate || d.dt}</td>
                                                <td className="px-3 py-2.5 text-right font-bold">{fmtWon(d.totalAssets)}</td>
                                                <td className={classNames('px-3 py-2.5 text-right font-bold', ep > 0 ? 'text-rose-400' : ep < 0 ? 'text-blue-400' : 'text-slate-300')}>
                                                    {ep > 0 ? '+' : ''}{fmtWon(ep)}
                                                </td>
                                                <td className={classNames('px-3 py-2.5 text-right font-bold', dp > 0 ? 'text-rose-400' : dp < 0 ? 'text-blue-400' : 'text-slate-300')}>
                                                    {dp > 0 ? '+' : ''}{fmtWon(dp)} ({dr > 0 ? '+' : ''}{dr.toFixed(2)}%)
                                                </td>
                                                <td className={classNames('px-4 py-2.5 text-right font-bold', cr > 0 ? 'text-rose-400' : cr < 0 ? 'text-blue-400' : 'text-slate-300')}>
                                                    {cr > 0 ? '+' : ''}{cr.toFixed(2)}%
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
                </>
                )}
            </div>
        </div>
    );
};

export default AdminAiPerformanceReport;
