import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Bot, Play, RotateCcw, TrendingUp, TrendingDown, Wallet,
    PieChart, Clock, ArrowUpRight, ArrowDownRight, Sparkles, RefreshCw, PlusCircle, X, Building2, Send, Calendar
} from 'lucide-react';
import {
    fetchPaperTradingDashboard,
    runAiPaperTrading,
    resetAiPaperTrading,
    sellPaperTradingStock,
    depositAiPaperTrading,
    fetchKisVtsDashboard,
    placeKisVtsOrder,
    toggleKisVtsAutoTrade,
    toggleKisVtsBuyHold,
    runKisVtsAutoTradeNow,
    setKisVtsStockStyle,
    fetchKisDailyHistory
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

    // KIS 모의투자 실계좌 단일 메인 모드 (Stale-While-Revalidate 캐시로 0.1초 즉시 렌더링)
    const [activeTab] = useState('KIS_VTS');
    const [kisData, setKisData] = useState(() => {
        try {
            const raw = localStorage.getItem('kis_vts_cache_v1');
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    });
    const [kisAutoEnabled, setKisAutoEnabled] = useState(() => localStorage.getItem('kis_auto_trade_yn') === 'Y');
    const [kisBuyHold, setKisBuyHold] = useState(() => localStorage.getItem('kis_buy_hold_yn') === 'Y');
    const [kisBuyHoldToggling, setKisBuyHoldToggling] = useState(false);
    const [kisLoading, setKisLoading] = useState(false);
    const [kisOrderForm, setKisOrderForm] = useState({
        stockCode: '005930',
        side: 'BUY',
        qty: 1,
        price: 0,
        ordDvsn: '01'
    });
    const [kisOrdering, setKisOrdering] = useState(false);
    const [kisOrderMsg, setKisOrderMsg] = useState(null);
    const [kisToggling, setKisToggling] = useState(false);
    const [kisAiRunning, setKisAiRunning] = useState(false);
    const [kisAutoMsg, setKisAutoMsg] = useState('');
    const [kisStyleSaving, setKisStyleSaving] = useState(false);

    const todayIso = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const defaultStartIso = new Date(Date.now() + 9 * 3600 * 1000 - 30 * 86400 * 1000).toISOString().slice(0, 10);
    const [dailyStartDate, setDailyStartDate] = useState(defaultStartIso);
    const [dailyEndDate, setDailyEndDate] = useState(todayIso);
    const [dailyHistory, setDailyHistory] = useState([]);
    const [dailyLoading, setDailyLoading] = useState(false);

    const loadDailyHistory = useCallback(async (sDate, eDate) => {
        setDailyLoading(true);
        try {
            const rows = await fetchKisDailyHistory(sDate ?? dailyStartDate, eDate ?? dailyEndDate);
            if (Array.isArray(rows)) setDailyHistory(rows);
        } catch (e) {
            console.error('Failed to load daily history', e);
        } finally {
            setDailyLoading(false);
        }
    }, [dailyStartDate, dailyEndDate]);

    const handleChangeKisStockStyle = async (stockCode, style) => {
        if (kisStyleSaving) return;
        setKisStyleSaving(true);
        try {
            const res = await setKisVtsStockStyle(stockCode, style);
            if (res) setKisData(res);
        } finally {
            setKisStyleSaving(false);
        }
    };

    const handleToggleKisAuto = async () => {
        if (kisToggling) return;
        const prevVal = kisAutoEnabled;
        const nextVal = !prevVal;
        setKisAutoEnabled(nextVal);
        localStorage.setItem('kis_auto_trade_yn', nextVal ? 'Y' : 'N');
        setKisToggling(true);
        try {
            const res = await toggleKisVtsAutoTrade(nextVal);
            if (res) {
                setKisData(res);
                if (typeof res.autoTradeEnabled === 'boolean') {
                    setKisAutoEnabled(res.autoTradeEnabled);
                    localStorage.setItem('kis_auto_trade_yn', res.autoTradeEnabled ? 'Y' : 'N');
                }
                if (typeof res.buyHoldEnabled === 'boolean') {
                    setKisBuyHold(res.buyHoldEnabled);
                    localStorage.setItem('kis_buy_hold_yn', res.buyHoldEnabled ? 'Y' : 'N');
                }
            }
        } catch (e) {
            setKisAutoEnabled(prevVal);
            localStorage.setItem('kis_auto_trade_yn', prevVal ? 'Y' : 'N');
        } finally {
            setKisToggling(false);
        }
    };

    const handleToggleKisBuyHold = async () => {
        if (kisBuyHoldToggling) return;
        const prevVal = kisBuyHold;
        const nextVal = !prevVal;
        setKisBuyHold(nextVal);
        localStorage.setItem('kis_buy_hold_yn', nextVal ? 'Y' : 'N');
        setKisBuyHoldToggling(true);
        try {
            const res = await toggleKisVtsBuyHold(nextVal);
            if (res) {
                setKisData(res);
                if (typeof res.buyHoldEnabled === 'boolean') {
                    setKisBuyHold(res.buyHoldEnabled);
                    localStorage.setItem('kis_buy_hold_yn', res.buyHoldEnabled ? 'Y' : 'N');
                }
            }
        } catch {
            setKisBuyHold(prevVal);
            localStorage.setItem('kis_buy_hold_yn', prevVal ? 'Y' : 'N');
        } finally {
            setKisBuyHoldToggling(false);
        }
    };

    const handleRunKisAiNow = async () => {
        if (kisAiRunning) return;
        setKisAiRunning(true);
        setKisAutoMsg('');
        try {
            const res = await runKisVtsAutoTradeNow();
            if (res) {
                setKisData(res);
                if (res.autoActionMessage) setKisAutoMsg(res.autoActionMessage);
            }
        } finally {
            setKisAiRunning(false);
        }
    };

    const loadKisData = useCallback(async () => {
        setKisLoading(true);
        try {
            const res = await fetchKisVtsDashboard();
            if (res) {
                const isHealthy = !res.error && (!res.rtCd || res.rtCd === '0');
                setKisData(prev => {
                    if (!isHealthy && prev?.summary?.totalAssets) {
                        return { ...prev, message: res.message || prev.message, error: res.error || prev.error };
                    }
                    return res;
                });
                if (isHealthy) {
                    try {
                        localStorage.setItem('kis_vts_cache_v1', JSON.stringify(res));
                    } catch {}
                }
                if (typeof res.autoTradeEnabled === 'boolean') {
                    setKisAutoEnabled(res.autoTradeEnabled);
                    localStorage.setItem('kis_auto_trade_yn', res.autoTradeEnabled ? 'Y' : 'N');
                }
                if (typeof res.buyHoldEnabled === 'boolean') {
                    setKisBuyHold(res.buyHoldEnabled);
                    localStorage.setItem('kis_buy_hold_yn', res.buyHoldEnabled ? 'Y' : 'N');
                }
            }
        } catch (e) {
            console.error('Failed to load KIS VTS dashboard', e);
        } finally {
            setKisLoading(false);
        }
    }, []);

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
        loadKisData().then(() => loadDailyHistory());
    }, [loadKisData, loadDailyHistory]);

    const handleKisOrder = async (customOrder) => {
        const payload = customOrder || kisOrderForm;
        if (kisOrdering) return;
        setKisOrdering(true);
        setKisOrderMsg(null);
        try {
            const res = await placeKisVtsOrder({
                stockCode: String(payload.stockCode || '').trim(),
                side: payload.side || 'BUY',
                qty: Number(payload.qty) || 0,
                price: Number(payload.price) || 0,
                ordDvsn: payload.ordDvsn || '01'
            });
            setKisOrderMsg(res);
            if (res?.success) {
                await loadKisData();
            }
        } finally {
            setKisOrdering(false);
        }
    };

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
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                <Building2 size={12} />
                                KIS VTS Paper Trading · 2026.12.21 ~ 2027.03.21
                            </div>
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                                KIS AI 모의투자 실계좌
                            </h1>
                            <p className="text-xs text-slate-400">
                                한국투자증권 모의투자 계좌 연동 · 30분 주기 AI 자동매매 + 1분 실시간 손절(-3%)·목표익절 감시 (한도 8,000만원)
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                onClick={loadKisData}
                                disabled={kisLoading}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)]/80 hover:bg-[var(--theme-bg)] text-xs font-semibold transition-all"
                            >
                                <RefreshCw size={13} className={kisLoading ? 'animate-spin' : ''} />
                                새로고침
                            </button>
                        </div>
                    </div>
                </div>

                {activeTab === 'KIS_VTS' ? (
                    <div className="space-y-5">
                        {kisData?.error && (
                            <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold">
                                {kisData.error}
                            </div>
                        )}

                        {/* KIS 요약 KPI 4종 */}
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 flex flex-col gap-3">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div className="space-y-1 flex-1">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-bold">
                                            KIS AI 자동매매 (한도 8,000만원 / 예비현금 2,000만원)
                                        </span>
                                        <span className={classNames(
                                            'px-2 py-0.5 rounded-full text-[10px] font-bold border',
                                            kisAutoEnabled
                                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                                : 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                                        )}>
                                            {kisAutoEnabled ? 'AUTO ON' : 'AUTO OFF'}
                                        </span>
                                        {kisBuyHold && (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-500/15 text-amber-400 border-amber-500/30">
                                                수동 관망중 (매수중단)
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-[11px] text-slate-400">
                                        운영시간: <span className="text-[var(--theme-text)] font-semibold">평일 09:00~15:30 (정규장 전용 · 장후매매 미지원)</span> · 30분 AI 매수 + 1분 손절(-3%)·익절·상한가(+25%↑, 장기 제외) · 매입금{' '}
                                        <span className="text-[var(--theme-text)] font-bold">
                                            {fmtWon(kisData?.summary?.purchaseTotal)}
                                        </span>{' '}
                                        / 80,000,000원 (
                                        {Math.min(100, Math.round(((Number(kisData?.summary?.purchaseTotal) || 0) / 80000000) * 100))}% 사용)
                                    </div>
                                    {(kisAutoMsg || kisData?.lastAutoAction) && (
                                        <div className="text-[11px] text-emerald-400 font-medium">
                                            {kisAutoMsg || kisData?.lastAutoAction}
                                        </div>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={kisAutoEnabled}
                                        onClick={handleToggleKisAuto}
                                        disabled={kisToggling}
                                        className={classNames(
                                            'relative inline-flex h-7 w-13 items-center rounded-full transition-colors border px-1',
                                            kisAutoEnabled
                                                ? 'bg-emerald-600 border-emerald-400'
                                                : 'bg-slate-700 border-slate-600'
                                        )}
                                    >
                                        <span
                                            className={classNames(
                                                'inline-block h-5 w-5 transform rounded-full bg-white transition-transform shadow',
                                                kisAutoEnabled ? 'translate-x-6' : 'translate-x-0'
                                            )}
                                        />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleToggleKisBuyHold}
                                        disabled={kisBuyHoldToggling}
                                        className={classNames(
                                            'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all disabled:opacity-50',
                                            kisBuyHold
                                                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20'
                                                : 'bg-[var(--theme-bg)] hover:bg-amber-500/10 text-amber-400 border-amber-500/40'
                                        )}
                                    >
                                        {kisBuyHold ? '▶ 매수 재개' : '⏸ 관망 (매수중단)'}
                                    </button>
                                    <button
                                        onClick={handleRunKisAiNow}
                                        disabled={kisAiRunning}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all disabled:opacity-50"
                                    >
                                        <Play size={13} className={kisAiRunning ? 'animate-pulse' : ''} />
                                        {kisAiRunning ? 'AI 매매 실행 중...' : '지금 KIS AI 매매 실행'}
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                                <div className="text-xs text-slate-400 flex items-center justify-between">
                                    <span>총 평가자산</span>
                                    <Wallet size={14} className="text-emerald-400" />
                                </div>
                                <div className="text-lg sm:text-xl font-bold tabular-nums">
                                    {fmtWon(kisData?.summary?.totalAssets)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                    모의투자 기간 2026.12.21 ~ 2027.03.21
                                </div>
                            </div>

                            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                                <div className="text-xs text-slate-400 flex items-center justify-between">
                                    <span>가용 현금 (D+2 정산)</span>
                                    <Building2 size={14} className="text-indigo-400" />
                                </div>
                                <div className="text-lg sm:text-xl font-bold tabular-nums">
                                    {fmtWon(kisData?.summary?.d2CashBalance ?? kisData?.summary?.orderableCash ?? kisData?.summary?.cashBalance)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                    결제전 예수금 {fmtWon(kisData?.summary?.cashBalance)}
                                </div>
                            </div>

                            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                                <div className="text-xs text-slate-400 flex items-center justify-between">
                                    <span>주식 평가금액</span>
                                    <PieChart size={14} className="text-sky-400" />
                                </div>
                                <div className="text-lg sm:text-xl font-bold tabular-nums">
                                    {fmtWon(kisData?.summary?.stockEvalTotal)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                    매입금액 {fmtWon(kisData?.summary?.purchaseTotal)}
                                </div>
                            </div>

                            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-1">
                                <div className="text-xs text-slate-400 flex items-center justify-between">
                                    <span>평가 손익</span>
                                    {(kisData?.summary?.evalPnl || 0) >= 0 ? (
                                        <TrendingUp size={14} className="text-emerald-400" />
                                    ) : (
                                        <TrendingDown size={14} className="text-rose-400" />
                                    )}
                                </div>
                                <div className={classNames(
                                    'text-lg sm:text-xl font-bold tabular-nums',
                                    (kisData?.summary?.evalPnl || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                )}>
                                    {(kisData?.summary?.evalPnl || 0) >= 0 ? '+' : ''}
                                    {fmtWon(kisData?.summary?.evalPnl)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                    전일대비 {Number(kisData?.summary?.dailyReturnRate || 0).toFixed(2)}%
                                </div>
                            </div>
                        </div>

                        {/* KIS 모의투자 테스트 주문 패널 */}
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-3">
                            <div className="flex items-center justify-between">
                                <h2 className="text-sm font-bold flex items-center gap-1.5">
                                    <Send size={14} className="text-emerald-400" />
                                    KIS 모의투자 주문 테스트 (VTTC0802U / VTTC0801U)
                                </h2>
                                <span className="text-[11px] text-slate-400">장중(09:00~15:30) 실제 모의서버 체결</span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                                <div>
                                    <label className="block text-[11px] text-slate-400 mb-1">종목코드</label>
                                    <input
                                        type="text"
                                        maxLength={6}
                                        value={kisOrderForm.stockCode}
                                        onChange={(e) => setKisOrderForm({ ...kisOrderForm, stockCode: e.target.value })}
                                        placeholder="005930"
                                        className="w-full px-3 py-2 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-mono font-bold outline-none focus:border-emerald-500"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] text-slate-400 mb-1">매매구분</label>
                                    <select
                                        value={kisOrderForm.side}
                                        onChange={(e) => setKisOrderForm({ ...kisOrderForm, side: e.target.value })}
                                        className="w-full px-2.5 py-2 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-bold outline-none"
                                    >
                                        <option value="BUY">매수</option>
                                        <option value="SELL">매도</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[11px] text-slate-400 mb-1">주문유형</label>
                                    <select
                                        value={kisOrderForm.ordDvsn}
                                        onChange={(e) => setKisOrderForm({ ...kisOrderForm, ordDvsn: e.target.value })}
                                        className="w-full px-2.5 py-2 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-bold outline-none"
                                    >
                                        <option value="01">시장가</option>
                                        <option value="00">지정가</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[11px] text-slate-400 mb-1">수량(주)</label>
                                    <input
                                        type="number"
                                        min="1"
                                        value={kisOrderForm.qty}
                                        onChange={(e) => setKisOrderForm({ ...kisOrderForm, qty: e.target.value })}
                                        className="w-full px-3 py-2 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-bold tabular-nums outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] text-slate-400 mb-1">단가(지정가)</label>
                                    <input
                                        type="number"
                                        min="0"
                                        disabled={kisOrderForm.ordDvsn === '01'}
                                        value={kisOrderForm.ordDvsn === '01' ? 0 : kisOrderForm.price}
                                        onChange={(e) => setKisOrderForm({ ...kisOrderForm, price: e.target.value })}
                                        className="w-full px-3 py-2 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-bold tabular-nums outline-none disabled:opacity-40"
                                    />
                                </div>
                                <button
                                    onClick={() => handleKisOrder()}
                                    disabled={kisOrdering}
                                    className={classNames(
                                        'px-4 py-2 rounded-lg text-xs font-bold text-white transition-all disabled:opacity-50',
                                        kisOrderForm.side === 'BUY' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-blue-600 hover:bg-blue-500'
                                    )}
                                >
                                    {kisOrdering ? '전송 중...' : (kisOrderForm.side === 'BUY' ? '모의 매수' : '모의 매도')}
                                </button>
                            </div>

                            {kisOrderMsg && (
                                <div className={classNames(
                                    'px-3 py-2 rounded-lg text-xs font-semibold border',
                                    kisOrderMsg.success
                                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                        : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                )}>
                                    {kisOrderMsg.success ? `✅ 주문 접수 완료 (주문번호 ${kisOrderMsg.orderNo}) · ` : '⚠️ '}
                                    {kisOrderMsg.message}
                                </div>
                            )}
                        </div>

                        {/* KIS 보유종목 테이블 */}
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--theme-border)] flex items-center justify-between">
                                <h2 className="text-sm font-bold">KIS 모의계좌 보유 종목 ({(kisData?.holdings || []).length}종목)</h2>
                                <span className="text-[11px] text-slate-400">{kisData?.message}</span>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead className="bg-[var(--theme-bg)]/50 text-slate-400 border-b border-[var(--theme-border)]">
                                        <tr>
                                            <th className="text-left px-4 py-2.5 font-semibold">종목</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">보유(가능)</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">매입평단</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">현재가</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">평가금액</th>
                                            <th className="text-right px-4 py-2.5 font-semibold">평가손익(수익률)</th>
                                            <th className="text-center px-3 py-2.5 font-semibold">AI 자동 전략 (변경가능)</th>
                                            <th className="text-right px-4 py-2.5 font-semibold">주문</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--theme-border)]">
                                        {(kisData?.holdings || []).length === 0 ? (
                                            <tr>
                                                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                                                    보유 중인 KIS 모의투자 종목이 없습니다. 위 주문 테스트로 매수해 보세요.
                                                </td>
                                            </tr>
                                        ) : (
                                            (kisData?.holdings || []).map((h) => {
                                                const up = Number(h.pnl) >= 0;
                                                return (
                                                    <tr
                                                        key={h.stockCode}
                                                        onClick={() => navigate(`/stock/${h.stockCode}`)}
                                                        className="hover:bg-[var(--theme-bg)]/40 cursor-pointer"
                                                    >
                                                        <td className="px-4 py-2.5">
                                                            <div className="font-bold">{h.stockName}</div>
                                                            <div className="text-[11px] text-slate-500 font-mono">{h.stockCode}</div>
                                                        </td>
                                                        <td className="px-3 py-2.5 text-right tabular-nums">
                                                            {h.quantity.toLocaleString()}주 <span className="text-slate-500">({h.orderableQty})</span>
                                                        </td>
                                                        <td className="px-3 py-2.5 text-right tabular-nums">{fmtWon(h.avgPrice)}</td>
                                                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{fmtWon(h.currentPrice)}</td>
                                                        <td className="px-3 py-2.5 text-right tabular-nums">{fmtWon(h.evalAmount)}</td>
                                                        <td className={classNames('px-4 py-2.5 text-right tabular-nums font-bold', up ? 'text-emerald-400' : 'text-rose-400')}>
                                                            {up ? '+' : ''}{fmtWon(h.pnl)} ({up ? '+' : ''}{Number(h.returnRate).toFixed(2)}%)
                                                        </td>
                                                        <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                                            <select
                                                                value={h.tradeStyle || 'SWING'}
                                                                onChange={(e) => handleChangeKisStockStyle(h.stockCode, e.target.value)}
                                                                disabled={kisStyleSaving}
                                                                className="px-2 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[11px] font-bold outline-none focus:border-indigo-500"
                                                            >
                                                                <option value="SCALP">⚡ 단타 (+3.5%)</option>
                                                                <option value="SWING">🌊 스윙 (+7%)</option>
                                                                <option value="MID">🏔️ 중기 (+15%)</option>
                                                                <option value="LONG">🦅 장기 (+66%)</option>
                                                            </select>
                                                        </td>
                                                        <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                                            <div className="inline-flex items-center justify-end gap-1.5">
                                                                <button
                                                                    onClick={() => {
                                                                        const input = window.prompt(`${h.stockName}(${h.stockCode}) 시장가 추가 매수 수량(주)을 입력하세요.`, '1');
                                                                        if (!input) return;
                                                                        const addQty = parseInt(input, 10);
                                                                        if (!addQty || addQty <= 0) return;
                                                                        handleKisOrder({ stockCode: h.stockCode, side: 'BUY', qty: addQty, price: 0, ordDvsn: '01' });
                                                                    }}
                                                                    disabled={kisOrdering}
                                                                    className="px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 text-rose-400 border border-rose-500/30 text-[11px] font-bold disabled:opacity-40"
                                                                >
                                                                    추가 매수
                                                                </button>
                                                                <button
                                                                    onClick={() => {
                                                                        if (window.confirm(`${h.stockName}(${h.stockCode}) ${h.orderableQty}주를 시장가로 매도할까요?`)) {
                                                                            handleKisOrder({ stockCode: h.stockCode, side: 'SELL', qty: h.orderableQty, price: 0, ordDvsn: '01' });
                                                                        }
                                                                    }}
                                                                    disabled={kisOrdering || h.orderableQty <= 0}
                                                                    className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 border border-blue-500/30 text-[11px] font-bold disabled:opacity-40"
                                                                >
                                                                    시장가 매도
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* KIS 당일 주문/체결 내역 */}
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--theme-border)] flex items-center justify-between">
                                <h2 className="text-sm font-bold">당일 KIS 주문·체결 내역 ({(kisData?.orders || []).length}건)</h2>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead className="bg-[var(--theme-bg)]/50 text-slate-400 border-b border-[var(--theme-border)]">
                                        <tr>
                                            <th className="text-left px-4 py-2 font-semibold">시각</th>
                                            <th className="text-left px-3 py-2 font-semibold">종목</th>
                                            <th className="text-center px-3 py-2 font-semibold">구분</th>
                                            <th className="text-right px-3 py-2 font-semibold">주문(체결)</th>
                                            <th className="text-right px-4 py-2 font-semibold">체결단가</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--theme-border)]">
                                        {(kisData?.orders || []).length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                                                    오늘 접수된 KIS 모의투자 주문 내역이 없습니다.
                                                </td>
                                            </tr>
                                        ) : (
                                            (kisData?.orders || []).map((o, idx) => (
                                                <tr key={`${o.orderNo}-${idx}`} className="hover:bg-[var(--theme-bg)]/30">
                                                    <td className="px-4 py-2 font-mono text-slate-400">{o.orderTime}</td>
                                                    <td className="px-3 py-2 font-bold">{o.stockName} <span className="text-slate-500 font-mono">({o.stockCode})</span></td>
                                                    <td className="px-3 py-2 text-center">
                                                        <span className={classNames(
                                                            'px-2 py-0.5 rounded text-[10px] font-bold',
                                                            o.side === 'BUY' ? 'bg-rose-500/15 text-rose-400' : 'bg-blue-500/15 text-blue-400'
                                                        )}>
                                                            {o.sideName || o.side}
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-2 text-right tabular-nums">{o.ordQty}주 ({o.execQty}주)</td>
                                                    <td className="px-4 py-2 text-right tabular-nums">{fmtWon(o.execPrice || o.ordPrice)}</td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* KIS AI 투자 판단 일지 & 매매 근거 히스토리 */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                            <div className="lg:col-span-6 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-3">
                                <h2 className="text-sm font-bold flex items-center gap-1.5">
                                    <Bot size={15} className="text-emerald-400" />
                                    KIS AI 투자 판단 일지 ({(kisData?.aiLogs || []).length})
                                </h2>
                                {(kisData?.aiLogs || []).length === 0 ? (
                                    <div className="py-10 text-center text-xs text-slate-500">
                                        아직 KIS AI 판단 일지가 없습니다. (평일 09:00~15:30 30분 주기 또는 [KIS AI 매매 실행] 시 자동 기록)
                                    </div>
                                ) : (
                                    <div className="space-y-2.5 max-h-[340px] overflow-y-auto custom-scrollbar pr-1">
                                        {(kisData?.aiLogs || []).map((log) => (
                                            <div key={log.id} className="p-3 rounded-xl bg-[var(--theme-bg)]/50 border border-[var(--theme-border)]/70 space-y-1.5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-[11px] font-semibold text-emerald-400 truncate">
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

                            <div className="lg:col-span-6 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 space-y-3">
                                <h2 className="text-sm font-bold flex items-center gap-1.5">
                                    <Sparkles size={15} className="text-indigo-400" />
                                    KIS AI 매매 근거 히스토리 ({(kisData?.aiTrades || []).length})
                                </h2>
                                {(kisData?.aiTrades || []).length === 0 ? (
                                    <div className="py-10 text-center text-xs text-slate-500">
                                        아직 AI 매매 근거 기록이 없습니다.
                                    </div>
                                ) : (
                                    <div className="space-y-2 max-h-[340px] overflow-y-auto custom-scrollbar pr-1">
                                        {(kisData?.aiTrades || []).map((t) => {
                                            const isBuy = t.side === 'BUY';
                                            return (
                                                <div key={t.id} className="p-3 rounded-xl bg-[var(--theme-bg)]/45 border border-[var(--theme-border)]/60 space-y-1">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2">
                                                            <span className={classNames(
                                                                'inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[10px] font-bold',
                                                                isBuy ? 'bg-rose-500/15 text-rose-400' : 'bg-blue-500/15 text-blue-400'
                                                            )}>
                                                                {isBuy ? '매수' : '매도'}
                                                            </span>
                                                            <span className="font-bold text-xs">{t.stockName}</span>
                                                            <span className="text-[10px] text-slate-500 font-mono">{t.stockCode}</span>
                                                        </div>
                                                        <span className="text-[10px] text-slate-500">{t.tradedAt}</span>
                                                    </div>
                                                    <p className="text-[11px] text-slate-400 leading-relaxed">{t.reason}</p>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 일별 투자 손익 & 상승/하락률 리포트 (날짜 조회) */}
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--theme-border)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                                <div className="flex items-center gap-2">
                                    <Calendar size={15} className="text-indigo-400" />
                                    <h2 className="text-sm font-bold">일별 평가손익 · 등락률 리포트 ({dailyHistory.length}일)</h2>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const s = new Date(Date.now() + 9 * 3600 * 1000 - 7 * 86400 * 1000).toISOString().slice(0, 10);
                                            const e = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
                                            setDailyStartDate(s);
                                            setDailyEndDate(e);
                                            loadDailyHistory(s, e);
                                        }}
                                        className="px-2 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] hover:border-indigo-500 text-[11px] font-semibold"
                                    >
                                        7일
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const s = new Date(Date.now() + 9 * 3600 * 1000 - 30 * 86400 * 1000).toISOString().slice(0, 10);
                                            const e = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
                                            setDailyStartDate(s);
                                            setDailyEndDate(e);
                                            loadDailyHistory(s, e);
                                        }}
                                        className="px-2 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] hover:border-indigo-500 text-[11px] font-semibold"
                                    >
                                        30일
                                    </button>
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
                                        onClick={() => loadDailyHistory(dailyStartDate, dailyEndDate)}
                                        disabled={dailyLoading}
                                        className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold disabled:opacity-50"
                                    >
                                        {dailyLoading ? '조회중' : '조회'}
                                    </button>
                                </div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead className="bg-[var(--theme-bg)]/50 text-slate-400 border-b border-[var(--theme-border)]">
                                        <tr>
                                            <th className="text-left px-4 py-2.5 font-semibold">일자</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">총 평가자산</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">주식 평가(매입)</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">평가손익(+-)</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">일일 증감(등락률)</th>
                                            <th className="text-right px-3 py-2.5 font-semibold">누적 수익률</th>
                                            <th className="text-center px-4 py-2.5 font-semibold">보유</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--theme-border)]">
                                        {dailyHistory.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                                                    선택한 기간의 일별 기록이 없습니다.
                                                </td>
                                            </tr>
                                        ) : (
                                            dailyHistory.map((d) => {
                                                const evalPnl = Number(d.evalPnl || 0);
                                                const dailyPnl = Number(d.dailyPnl || 0);
                                                const dailyRt = Number(d.dailyReturnRate || 0);
                                                const cumRt = Number(d.cumReturnRate || 0);
                                                return (
                                                    <tr key={d.tradeDate} className="hover:bg-[var(--theme-bg)]/30 tabular-nums">
                                                        <td className="px-4 py-2.5 font-mono font-semibold">
                                                            {d.tradeDate}
                                                            {d.updatedTime && <span className="text-[10px] text-slate-500 ml-1.5">({d.updatedTime})</span>}
                                                        </td>
                                                        <td className="px-3 py-2.5 text-right font-bold">{fmtWon(d.totalAssets)}</td>
                                                        <td className="px-3 py-2.5 text-right text-slate-400">
                                                            {fmtWon(d.stockEvalTotal)} <span className="text-[10px]">({fmtWon(d.purchaseTotal)})</span>
                                                        </td>
                                                        <td className={classNames('px-3 py-2.5 text-right font-bold', evalPnl > 0 ? 'text-rose-400' : evalPnl < 0 ? 'text-blue-400' : 'text-slate-300')}>
                                                            {evalPnl > 0 ? '+' : ''}{fmtWon(evalPnl)}
                                                        </td>
                                                        <td className={classNames('px-3 py-2.5 text-right font-bold', dailyPnl > 0 ? 'text-rose-400' : dailyPnl < 0 ? 'text-blue-400' : 'text-slate-300')}>
                                                            {dailyPnl > 0 ? '+' : ''}{fmtWon(dailyPnl)} ({dailyRt > 0 ? '+' : ''}{dailyRt.toFixed(2)}%)
                                                        </td>
                                                        <td className={classNames('px-3 py-2.5 text-right font-bold', cumRt > 0 ? 'text-rose-400' : cumRt < 0 ? 'text-blue-400' : 'text-slate-300')}>
                                                            {cumRt > 0 ? '+' : ''}{cumRt.toFixed(2)}%
                                                        </td>
                                                        <td className="px-4 py-2.5 text-center">{d.holdingsCount}종목</td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                ) : (
                <>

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
                </>
                )}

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
