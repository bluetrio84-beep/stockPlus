import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ZAxis, ReferenceLine, Cell, LabelList } from 'recharts';
import { getAuthHeader, searchStocks } from '../api/stockApi';
import { Maximize2, Loader2, X, TrendingUp, BarChart2, RefreshCw, Search, Sparkles, ArrowUpRight } from 'lucide-react';
import classNames from 'classnames';

const AdminChartDashboard = () => {
    const navigate = useNavigate();
    const [data, setData] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [lastUpdated, setLastUpdated] = useState(null);
    const [activeBubble, setActiveBubble] = useState(null);
    const [leadStocksInfo, setLeadStocksInfo] = useState(null);
    const [isFetchingLead, setIsFetchingLead] = useState(false);

    // 필터 및 검색 상태 ('ALL' | 'BUY' | 'TOP20')
    const [filterMode, setFilterMode] = useState('ALL');
    const [searchQuery, setSearchQuery] = useState('');

    const fetchChartData = useCallback(async () => {
        try {
            setIsLoading(true);
            const res = await fetch('/api/admin/intelligence/dashboard', { headers: getAuthHeader() });
            if (res.ok) {
                const json = await res.json();
                if (json.heatmap) {
                    const processed = json.heatmap
                        .map(item => ({
                            name: item.industry_name,
                            x: parseFloat(item.change_rate || 0),
                            y: parseInt(item.ai_score || 50),
                            z: parseInt(item.trade_amount || 0) / 100,
                            signal: item.ai_signal || 'WAIT'
                        }))
                        .filter(d => d.z > 0)
                        .sort((a, b) => b.z - a.z);
                    setData(processed);
                }
                setLastUpdated(new Date());
            }
        } catch (e) {
            console.error("Chart Data Fetch Error:", e);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchChartData();
        const interval = setInterval(fetchChartData, 60000);
        return () => clearInterval(interval);
    }, [fetchChartData]);

    const filteredData = useMemo(() => {
        let list = data;
        if (filterMode === 'BUY') {
            list = list.filter(d => d.signal === 'BUY');
        } else if (filterMode === 'TOP20') {
            list = list.slice(0, 20);
        }
        if (searchQuery.trim()) {
            const q = searchQuery.trim().toLowerCase();
            list = list.filter(d => (d.name || '').toLowerCase().includes(q));
        }

        // 주요 업종(거래대금 상위 10개 또는 BUY 신호 또는 필터/검색 활성 시) 버블 라벨 표시
        const topZThreshold = data.length >= 10 ? data[9].z : 0;
        const showAllLabels = filterMode !== 'ALL' || searchQuery.trim().length > 0;
        return list.map(d => ({
            ...d,
            shortLabel: (showAllLabels || d.signal === 'BUY' || d.z >= topZThreshold) ? d.name : ''
        }));
    }, [data, filterMode, searchQuery]);

    const buyCount = useMemo(() => data.filter(d => d.signal === 'BUY').length, [data]);

    const fetchLeadStocks = async (industryName) => {
        try {
            setIsFetchingLead(true);
            const res = await fetch(`/api/admin/intelligence/industry?industryName=${encodeURIComponent(industryName)}`, { headers: getAuthHeader() });
            if (res.ok) {
                const json = await res.json();
                setLeadStocksInfo(json.leadStocks || "정보 없음");
            }
        } catch {
            setLeadStocksInfo("정보 로드 실패");
        } finally {
            setIsFetchingLead(false);
        }
    };

    const handleLeadStockClick = async (rawText) => {
        // 예: "삼성전자(56,000 +1.2%)" -> "삼성전자"
        const cleanName = String(rawText || '').split('(')[0].split('[')[0].trim();
        if (!cleanName) return;
        try {
            const results = await searchStocks(cleanName);
            if (Array.isArray(results) && results.length > 0) {
                const exact = results.find(r => r.name === cleanName) || results[0];
                if (exact?.code) {
                    navigate(`/stock/${exact.code}`, { state: { stockName: exact.name || cleanName } });
                }
            }
        } catch (e) {
            console.error("Failed to navigate lead stock:", e);
        }
    };

    const onScatterClick = (node) => {
        if (node && node.payload) {
            setActiveBubble(node.payload);
            setLeadStocksInfo(null);
        }
    };

    const CustomTooltip = () => {
        if (!activeBubble) return null;
        const d = activeBubble;
        return (
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] p-4 sm:p-5 rounded-2xl shadow-2xl z-50 pointer-events-auto min-w-[230px] max-w-[290px] relative">
                <button
                    onClick={(e) => {
                        e.preventDefault(); e.stopPropagation();
                        setActiveBubble(null);
                        setLeadStocksInfo(null);
                    }}
                    className="absolute top-3 right-3 text-slate-500 hover:text-[var(--theme-text)] p-1 transition-colors"
                >
                    <X size={18} />
                </button>

                <p className="text-base font-black text-[var(--theme-text)] mb-3 pb-2 border-b border-[var(--theme-border)] flex justify-between items-center gap-2 pr-8">
                    <span>{d.name}</span>
                </p>

                <div className="grid grid-cols-2 gap-2.5 text-[11px] mb-4">
                    <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                        <span className="text-slate-500 font-bold uppercase tracking-tighter">등락률</span>
                        <span className={classNames("text-sm font-black", d.x > 0 ? "text-rose-500" : "text-blue-500")}>{d.x > 0 ? `+${d.x}%` : `${d.x}%`}</span>
                    </div>
                    <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                        <span className="text-slate-500 font-bold uppercase tracking-tighter">AI 점수</span>
                        <span className="text-sm font-black text-indigo-400">{d.y}점</span>
                    </div>
                    <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                        <span className="text-slate-500 font-bold uppercase tracking-tighter">AI 신호</span>
                        <span className={classNames("text-sm font-black", d.signal === 'BUY' ? "text-rose-500" : (d.signal === 'SELL' ? "text-blue-500" : "text-slate-400"))}>{d.signal}</span>
                    </div>
                    <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                        <span className="text-slate-500 font-bold uppercase tracking-tighter">거래대금</span>
                        <span className="text-sm font-black text-[var(--theme-text)] font-mono">{Math.round(d.z).toLocaleString()}억</span>
                    </div>
                </div>

                {leadStocksInfo ? (
                    <div className="bg-indigo-600/10 border border-indigo-500/30 p-3 rounded-xl">
                        <h4 className="text-[10px] font-black text-indigo-400 uppercase mb-2 flex items-center gap-1.5">
                            <TrendingUp size={12} /> 주도주 TOP 5 (클릭 시 차트 이동)
                        </h4>
                        <div className="space-y-1.5">
                            {leadStocksInfo.split(',').map((s, idx) => (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={(e) => {
                                        e.preventDefault(); e.stopPropagation();
                                        handleLeadStockClick(s);
                                    }}
                                    className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-[var(--theme-text)] hover:text-indigo-400 font-bold px-1.5 py-1 rounded-lg hover:bg-indigo-500/10 transition-colors"
                                >
                                    <span className="flex items-center gap-2 min-w-0 truncate">
                                        <span className="w-4 h-4 shrink-0 bg-indigo-600/30 text-[9px] flex items-center justify-center rounded-full text-indigo-300 font-black">{idx + 1}</span>
                                        <span className="truncate">{s.trim()}</span>
                                    </span>
                                    <ArrowUpRight size={12} className="shrink-0 opacity-60" />
                                </button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <button
                        onClick={(e) => {
                            e.preventDefault(); e.stopPropagation();
                            fetchLeadStocks(d.name);
                        }}
                        disabled={isFetchingLead}
                        className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black rounded-xl transition-all shadow-lg shadow-indigo-600/20 flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {isFetchingLead ? <Loader2 size={14} className="animate-spin" /> : <Maximize2 size={14} />}
                        상세 주도주 보기
                    </button>
                )}
            </div>
        );
    };

    return (
        <div className="flex-1 bg-[var(--theme-bg)] transition-colors duration-500 p-2 lg:p-6 h-full flex flex-col gap-3 lg:gap-4 overflow-hidden relative pb-20 lg:pb-5">
            <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 shrink-0">
                <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2.5">
                        <div className="p-1.5 bg-rose-600/20 rounded-lg border border-rose-500/30">
                            <BarChart2 className="text-rose-500" size={20} />
                        </div>
                        <h1 className="text-xl lg:text-2xl font-black text-[var(--theme-text)] tracking-tight uppercase italic">Market Bubble Chart</h1>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                            {filteredData.length}개 업종
                        </span>
                    </div>
                    <p className="text-slate-500 text-[10px] lg:text-xs font-black uppercase tracking-widest opacity-80 italic">
                        X: 등락률 · Y: AI 점수 · 크기: 거래대금
                    </p>
                </div>

                {/* 필터 · 검색 · 새로고침 컨트롤 바 */}
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center bg-[var(--theme-header)] p-0.5 rounded-xl border border-[var(--theme-border)]">
                        {[
                            { id: 'ALL', label: `전체 (${data.length})` },
                            { id: 'BUY', label: `BUY 신호 (${buyCount})`, icon: Sparkles },
                            { id: 'TOP20', label: '거래대금 TOP 20' }
                        ].map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => { setFilterMode(tab.id); setActiveBubble(null); }}
                                className={classNames(
                                    "flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10.5px] font-black transition-all",
                                    filterMode === tab.id
                                        ? "bg-indigo-600 text-white shadow-sm"
                                        : "text-slate-400 hover:text-[var(--theme-text)]"
                                )}
                            >
                                {tab.icon && <tab.icon size={11} />}
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <div className="relative">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="업종 검색..."
                            className="w-28 sm:w-36 pl-7 pr-2 py-1.5 rounded-xl bg-[var(--theme-header)] border border-[var(--theme-border)] text-[11px] font-bold text-[var(--theme-text)] placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                        />
                    </div>

                    <button
                        type="button"
                        onClick={fetchChartData}
                        disabled={isLoading}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[var(--theme-header)] border border-[var(--theme-border)] text-[11px] font-bold text-slate-400 hover:text-[var(--theme-text)] transition-colors"
                        title="새로고침"
                    >
                        <RefreshCw size={12} className={isLoading ? 'animate-spin text-indigo-400' : ''} />
                        {lastUpdated ? lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '갱신'}
                    </button>
                </div>
            </header>

            <div className="flex-1 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-2xl lg:rounded-3xl p-1 lg:p-5 shadow-2xl relative overflow-hidden flex flex-col">
                {/* 4사분면 직관 가이드 배지 */}
                <div className="pointer-events-none absolute top-3 left-14 z-10 hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-black text-emerald-400">
                    💎 2사분면: 바닥·선취매 (AI↑ 등락-)
                </div>
                <div className="pointer-events-none absolute top-3 right-5 z-10 hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-[10px] font-black text-rose-400">
                    🚀 1사분면: 주도·강세 (AI↑ 등락+)
                </div>
                <div className="pointer-events-none absolute bottom-10 left-14 z-10 hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-500/10 border border-slate-500/20 text-[10px] font-bold text-slate-400">
                    🌧️ 3사분면: 약세·침체
                </div>
                <div className="pointer-events-none absolute bottom-10 right-5 z-10 hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-[10px] font-bold text-amber-400">
                    ⚠️ 4사분면: 단기 과열/추격주의
                </div>

                {isLoading && data.length === 0 ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-500">
                        <Loader2 size={32} className="animate-spin text-indigo-500" />
                        <span className="text-xs font-bold uppercase tracking-widest">Visualizing Market...</span>
                    </div>
                ) : (
                    <ResponsiveContainer width="100%" height="100%">
                        <ScatterChart
                            margin={{ top: 28, right: 20, bottom: 14, left: -10 }}
                            onClick={() => { setActiveBubble(null); setLeadStocksInfo(null); }}
                        >
                            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                            <XAxis
                                type="number" dataKey="x" name="등락률" unit="%" stroke="#64748b"
                                tick={{ fontSize: 10, fill: 'var(--theme-text)', fontWeight: 'bold' }}
                                domain={['dataMin - 0.5', 'dataMax + 0.5']}
                            />
                            <YAxis
                                type="number" dataKey="y" name="AI점수" unit="점" width={45} stroke="#64748b"
                                tick={{ fontSize: 10, fill: 'var(--theme-text)', fontWeight: 'bold' }} domain={[0, 100]}
                            />
                            <ZAxis type="number" dataKey="z" range={[60, 4200]} name="거래대금" unit="억" />
                            <Tooltip
                                content={<CustomTooltip />}
                                active={!!activeBubble}
                                coordinate={activeBubble ? undefined : { x: 0, y: 0 }}
                                wrapperStyle={{ pointerEvents: 'auto', zIndex: 1000 }}
                            />
                            <ReferenceLine x={0} stroke="#475569" strokeDasharray="3 3" />
                            <ReferenceLine y={50} stroke="#475569" strokeDasharray="3 3" />
                            <Scatter
                                name="Sectors" data={filteredData}
                                onClick={(node, index, e) => { if (e) e.stopPropagation(); onScatterClick(node); }}
                                className="cursor-pointer"
                            >
                                <LabelList
                                    dataKey="shortLabel"
                                    position="top"
                                    style={{ fontSize: '10px', fontWeight: 800, fill: '#cbd5e1', pointerEvents: 'none' }}
                                />
                                {filteredData.map((entry, index) => {
                                    const isSignal = entry.signal === 'BUY' || entry.signal === 'SELL';
                                    const isActive = activeBubble?.name === entry.name;
                                    return (
                                        <Cell
                                            key={`cell-${index}`}
                                            fill={entry.x > 0 ? '#f43f5e' : '#3b82f6'}
                                            fillOpacity={isActive ? 1 : (isSignal ? 0.9 : 0.42)}
                                            stroke={isActive ? '#ffffff' : (entry.x > 0 ? '#fb7185' : '#60a5fa')}
                                            strokeWidth={isActive ? 3.5 : (isSignal ? 3 : 1)}
                                        />
                                    );
                                })}
                            </Scatter>
                        </ScatterChart>
                    </ResponsiveContainer>
                )}
            </div>
        </div>
    );
};

export default AdminChartDashboard;
