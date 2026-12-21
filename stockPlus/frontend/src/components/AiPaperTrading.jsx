import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Bot, Play, RotateCcw, TrendingUp, TrendingDown, Wallet,
    PieChart, Clock, ArrowUpRight, ArrowDownRight, Sparkles, RefreshCw, PlusCircle, X
} from 'lucide-react';
import {
    fetchPaperTradingDashboard,
    runAiPaperTrading,
    resetAiPaperTrading,
    sellPaperTradingStock,
    depositAiPaperTrading
} from '../api/stockApi';
import classNames from 'classnames';

const fmtWon = (v) => {
    const num = Number(v) || 0;
    return `${Math.round(num).toLocaleString()}원`;
};

const AiPaperTrading = () => {
    const navigate = useNavigate();
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState(false);
    const [resetting, setResetting] = useState(false);
    const [sellingCode, setSellingCode] = useState(null);
    const [noticeMsg, setNoticeMsg] = useState('');
    const [isDepositOpen, setIsDepositOpen] = useState(false);
    const [depositAmount, setDepositAmount] = useState('5000000');
    const [depositing, setDepositing] = useState(false);

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetchPaperTradingDashboard();
            if (res) setData(res);
        } catch (e) {
            console.error('Failed to load paper trading dashboard', e);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const handleRunAi = async () => {
        if (running || !marketOpen) return;
        setNoticeMsg('');
        setRunning(true);
        try {
            const res = await runAiPaperTrading();
            if (res) {
                setData(res);
                if (res.blocked && res.marketStatusMessage) {
                    setNoticeMsg(res.marketStatusMessage);
                }
            }
        } finally {
            setRunning(false);
        }
    };

    const handleReset = async () => {
        if (resetting) return;
        if (!window.confirm('가상 계좌를 초기 시드 10,000,000원으로 초기화할까요? (기존 보유 종목·매매내역이 삭제됩니다)')) {
            return;
        }
        setResetting(true);
        try {
            const res = await resetAiPaperTrading();
            if (res) setData(res);
        } finally {
            setResetting(false);
        }
    };

    const handleSellNow = async (e, stockCode, stockName) => {
        e.stopPropagation();
        if (sellingCode) return;
        if (!window.confirm(`${stockName}(${stockCode}) 보유 전량을 현재가로 즉시 매도할까요?`)) return;
        setSellingCode(stockCode);
        try {
            const res = await sellPaperTradingStock(stockCode);
            if (res) setData(res);
        } finally {
            setSellingCode(null);
        }
    };

    const handleDeposit = async () => {
        const amt = parseInt(String(depositAmount).replace(/,/g, ''), 10);
        if (!amt || amt <= 0) {
            alert('추가할 시드 금액(원)을 올바르게 입력해 주세요.');
            return;
        }
        setDepositing(true);
        try {
            const res = await depositAiPaperTrading(amt);
            if (res) {
                setData(res);
                setIsDepositOpen(false);
            }
        } finally {
            setDepositing(false);
        }
    };

    const summary = data?.summary || {
        initialCash: 10000000,
        cashBalance: 10000000,
        stockEvalTotal: 0,
        totalAssets: 10000000,
        totalPnl: 0,
        totalReturnRate: 0,
        realizedPnl: 0,
        totalFees: 0,
        unrealizedPnl: 0,
        totalTrades: 0,
        winTrades: 0
    };
    const marketOpen = Boolean(data?.marketOpen);
    const holdings = data?.holdings || [];
    const trades = data?.trades || [];
    const logs = data?.logs || [];

    const totalAssets = Number(summary.totalAssets) || 1;
    const cashPct = Math.round(((Number(summary.cashBalance) || 0) / totalAssets) * 100);
    const stockPct = 100 - cashPct;
    const isProfit = Number(summary.totalPnl) >= 0;

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-[var(--theme-bg)] text-[var(--theme-text)]">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">

                {/* 상단 헤더 & 액션 바 */}
                <div className="relative rounded-2xl overflow-hidden border border-[var(--theme-border)] bg-[var(--theme-header)] p-5 shadow-lg">
                    <img
                        src="/images/insight/insight_hero_macro.jpg"
                        alt=""
                        className="absolute inset-0 w-full h-full object-cover opacity-20"
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-[var(--theme-header)] via-[var(--theme-header)]/90 to-transparent" />

                    <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div className="space-y-1">
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                                <Bot size={12} />
                                AI Autonomous Paper Trading · Seed 1,000만원
                            </div>
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                                AI 자율 모의투자 펀드
                            </h1>
                            <p className="text-xs text-slate-400">
                                30분 단위 AI 매매 + 1분 실시간 자동손절(-4%) · KIS 1~5호가 잔량 기반 체결 (매수 0.015% / 매도 0.195%)
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                onClick={loadData}
                                disabled={loading}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)]/80 hover:bg-[var(--theme-bg)] text-xs font-semibold transition-all"
                            >
                                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                                새로고침
                            </button>
                            <button
                                onClick={() => setIsDepositOpen(true)}
                                disabled={running || depositing}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-xs font-semibold transition-all disabled:opacity-50"
                            >
                                <PlusCircle size={13} />
                                시드 추가
                            </button>
                            <button
                                onClick={handleReset}
                                disabled={resetting || running}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-xs font-semibold transition-all disabled:opacity-50"
                            >
                                <RotateCcw size={13} />
                                1,000만원 리셋
                            </button>
                            <button
                                onClick={handleRunAi}
                                disabled={running || !marketOpen}
                                title={!marketOpen ? '정규장 투자 시간(평일 09:00~15:20)에만 실행 가능합니다.' : 'AI 장세 분석 및 매매 즉시 실행'}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-lg shadow-indigo-600/25 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                                <Play size={13} className={running ? 'animate-pulse' : ''} />
                                {running ? 'AI 장세 분석 및 매매 중...' : (marketOpen ? '지금 AI 투자 실행' : '장 마감 (09:00~15:20만 실행)')}
                            </button>
                        </div>
                    </div>
                </div>

                {(!marketOpen || noticeMsg) && (
                    <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-medium flex items-center gap-2">
                        <Clock size={14} className="shrink-0" />
                        <span>{noticeMsg || '현재 한국 정규장 투자 시간(평일 09:00~15:20)이 아니므로 AI 투자 실행이 비활성화되어 있습니다.'}</span>
                    </div>
                )}

                {/* KPI 4종 카드 */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>총 평가자산</span>
                            <Wallet size={14} className="text-indigo-400" />
                        </div>
                        <div className="text-lg sm:text-xl font-bold tabular-nums">
                            {fmtWon(summary.totalAssets)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                            초기 시드 {fmtWon(summary.initialCash)}
                        </div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>누적 수익률</span>
                            {isProfit ? (
                                <TrendingUp size={14} className="text-emerald-400" />
                            ) : (
                                <TrendingDown size={14} className="text-rose-400" />
                            )}
                        </div>
                        <div className={classNames(
                            'text-lg sm:text-xl font-bold tabular-nums',
                            isProfit ? 'text-emerald-400' : 'text-rose-400'
                        )}>
                            {Number(summary.totalReturnRate) >= 0 ? '+' : ''}
                            {Number(summary.totalReturnRate).toFixed(2)}%
                        </div>
                        <div className={classNames(
                            'text-[11px] font-medium tabular-nums',
                            isProfit ? 'text-emerald-400/80' : 'text-rose-400/80'
                        )}>
                            {Number(summary.totalPnl) >= 0 ? '+' : ''}{fmtWon(summary.totalPnl)}
                        </div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>보유 주식 / 예수금</span>
                            <PieChart size={14} className="text-cyan-400" />
                        </div>
                        <div className="text-lg sm:text-xl font-bold tabular-nums">
                            {fmtWon(summary.stockEvalTotal)}
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                            현금 {fmtWon(summary.cashBalance)} ({cashPct}%)
                        </div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                        <div className="text-xs text-slate-400 flex items-center justify-between">
                            <span>실현 손익 / 매매</span>
                            <Sparkles size={14} className="text-amber-400" />
                        </div>
                        <div className={classNames(
                            'text-lg sm:text-xl font-bold tabular-nums',
                            Number(summary.realizedPnl) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        )}>
                            {Number(summary.realizedPnl) >= 0 ? '+' : ''}{fmtWon(summary.realizedPnl)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                            총 {summary.totalTrades || 0}건 체결 · 누적 제세·수수료 {fmtWon(summary.totalFees)}
                        </div>
                    </div>
                </div>

                {/* 자산 비중 바 */}
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-2">
                    <div className="flex justify-between text-xs font-medium">
                        <span className="text-indigo-400">주식 비중 {stockPct}%</span>
                        <span className="text-slate-400">현금 비중 {cashPct}%</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden flex">
                        <div className="bg-indigo-500 h-full transition-all duration-500" style={{ width: `${stockPct}%` }} />
                        <div className="bg-slate-600/70 h-full transition-all duration-500" style={{ width: `${cashPct}%` }} />
                    </div>
                </div>

                {/* 보유 종목 + AI 투자 일지 */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* 보유 종목 */}
                    <div className="lg:col-span-7 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                            <h2 className="text-sm font-bold">AI 보유 포트폴리오 ({holdings.length})</h2>
                            <span className="text-[11px] text-slate-400">실시간 현재가 반영</span>
                        </div>

                        {holdings.length === 0 ? (
                            <div className="py-12 text-center text-xs text-slate-500">
                                현재 보유 중인 종목이 없습니다. 상단 <strong className="text-indigo-400">지금 AI 투자 실행</strong> 버튼을 눌러보세요.
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                {holdings.map((h) => {
                                    const pnlPos = Number(h.unrealizedPnl) >= 0;
                                    return (
                                        <div
                                            key={h.stockCode}
                                            onClick={() => navigate(`/stock/${h.stockCode}`)}
                                            className="p-3 rounded-xl bg-[var(--theme-bg)]/50 border border-[var(--theme-border)]/70 hover:border-indigo-500/40 cursor-pointer flex items-center justify-between gap-3 transition-colors"
                                        >
                                            <div>
                                                <div className="font-bold text-sm flex items-center gap-1.5">
                                                    {h.stockName}
                                                    <span className="text-[11px] font-normal text-slate-500">{h.stockCode}</span>
                                                </div>
                                                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                                    {h.quantity}주 · 평단 {Math.round(h.avgPrice).toLocaleString()}원 → 현재 {Number(h.currentPrice).toLocaleString()}원
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-3 shrink-0">
                                                <div className="text-right">
                                                    <div className="text-sm font-bold tabular-nums">
                                                        {fmtWon(h.evalAmount)}
                                                    </div>
                                                    <div className={classNames(
                                                        'text-xs font-semibold tabular-nums',
                                                        pnlPos ? 'text-emerald-400' : 'text-rose-400'
                                                    )}>
                                                        {pnlPos ? '+' : ''}{Number(h.returnRate).toFixed(2)}% ({pnlPos ? '+' : ''}{fmtWon(h.unrealizedPnl)})
                                                    </div>
                                                </div>
                                                <button
                                                    onClick={(e) => handleSellNow(e, h.stockCode, h.stockName)}
                                                    disabled={sellingCode === h.stockCode}
                                                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-400 text-[11px] font-semibold transition-colors disabled:opacity-50"
                                                >
                                                    {sellingCode === h.stockCode ? '매도중' : '즉시매도'}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* AI 시황 판단 로그 */}
                    <div className="lg:col-span-5 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-3">
                        <h2 className="text-sm font-bold flex items-center gap-1.5">
                            <Bot size={15} className="text-indigo-400" />
                            AI 투자 판단 일지
                        </h2>
                        {logs.length === 0 ? (
                            <div className="py-12 text-center text-xs text-slate-500">
                                아직 AI 판단 기록이 없습니다.
                            </div>
                        ) : (
                            <div className="space-y-2.5 max-h-[360px] overflow-y-auto custom-scrollbar pr-1">
                                {logs.map((log) => (
                                    <div key={log.id} className="p-3 rounded-xl bg-[var(--theme-bg)]/50 border border-[var(--theme-border)]/70 space-y-1.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-[11px] font-semibold text-indigo-400 truncate">
                                                {log.actionSummary}
                                            </span>
                                            <span className="text-[10px] text-slate-500 shrink-0 flex items-center gap-1">
                                                <Clock size={10} />
                                                {log.createdAt}
                                            </span>
                                        </div>
                                        <p className="text-xs text-[var(--theme-text)]/85 leading-relaxed">
                                            {log.marketSummary}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* 매매 체결 내역 */}
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-3">
                    <h2 className="text-sm font-bold">AI 매매 체결 히스토리 ({trades.length})</h2>
                    {trades.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-500">
                            체결된 모의 매매 내역이 없습니다.
                        </div>
                    ) : (
                        <div className="space-y-2">
                            {trades.map((t) => {
                                const isBuy = t.side === 'BUY';
                                return (
                                    <div key={t.id} className="p-3 rounded-xl bg-[var(--theme-bg)]/45 border border-[var(--theme-border)]/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                        <div className="space-y-1">
                                            <div className="flex items-center gap-2">
                                                <span className={classNames(
                                                    'inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[11px] font-bold',
                                                    isBuy ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'
                                                )}>
                                                    {isBuy ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                                                    {isBuy ? '매수' : '매도'}
                                                </span>
                                                <span className="font-bold text-sm">{t.stockName}</span>
                                                <span className="text-[11px] text-slate-500">{t.stockCode}</span>
                                                <span className="text-[11px] text-slate-400">{t.tradedAt}</span>
                                            </div>
                                            <p className="text-xs text-slate-400 leading-relaxed">
                                                사유: {t.reason}
                                            </p>
                                        </div>
                                        <div className="text-left sm:text-right shrink-0 tabular-nums">
                                            <div className="text-xs font-semibold">
                                                {t.quantity}주 × {Math.round(t.price).toLocaleString()}원 = {fmtWon(t.totalAmount)}
                                            </div>
                                            <div className="text-[11px] text-slate-400">
                                                {isBuy ? '수수료' : '수수료·세금'} {fmtWon(t.fee)}
                                            </div>
                                            {!isBuy && (
                                                <div className={classNames(
                                                    'text-xs font-bold',
                                                    Number(t.realizedPnl) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                                )}>
                                                    실현손익 {Number(t.realizedPnl) >= 0 ? '+' : ''}{fmtWon(t.realizedPnl)}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

            </div>

            {/* 시드 추가 모달 */}
            {isDepositOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold flex items-center gap-1.5">
                                <PlusCircle size={16} className="text-emerald-400" />
                                가상 시드 추가 입금
                            </h3>
                            <button onClick={() => setIsDepositOpen(false)} className="text-slate-400 hover:text-white">
                                <X size={18} />
                            </button>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                            추가한 금액만큼 가용 예수금과 투자 원금이 함께 늘어나 수익률 왜곡 없이 운용 자금을 확장할 수 있습니다.
                        </p>
                        <div className="grid grid-cols-4 gap-1.5">
                            {[
                                { label: '+100만', val: 1000000 },
                                { label: '+300만', val: 3000000 },
                                { label: '+500만', val: 5000000 },
                                { label: '+1,000만', val: 10000000 },
                            ].map((p) => (
                                <button
                                    key={p.val}
                                    onClick={() => setDepositAmount(String(p.val))}
                                    className={classNames(
                                        'py-1.5 rounded-lg text-[11px] font-semibold border transition-colors',
                                        Number(depositAmount) === p.val
                                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                            : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-white'
                                    )}
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>
                        <div>
                            <label className="block text-[11px] font-semibold text-slate-400 mb-1">입금 금액 (원)</label>
                            <input
                                type="number"
                                value={depositAmount}
                                onChange={(e) => setDepositAmount(e.target.value)}
                                min="10000"
                                step="100000"
                                className="w-full px-3 py-2 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)] text-sm font-bold tabular-nums outline-none focus:border-emerald-500"
                            />
                            <div className="text-[11px] text-emerald-400 mt-1 text-right tabular-nums">
                                {fmtWon(Number(depositAmount) || 0)}
                            </div>
                        </div>
                        <div className="flex gap-2 pt-1">
                            <button
                                onClick={() => setIsDepositOpen(false)}
                                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold"
                            >
                                취소
                            </button>
                            <button
                                onClick={handleDeposit}
                                disabled={depositing}
                                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                            >
                                {depositing ? '입금 중...' : '시드 추가하기'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AiPaperTrading;
