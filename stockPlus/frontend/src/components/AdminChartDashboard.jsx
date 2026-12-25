import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Treemap, ResponsiveContainer } from 'recharts';
import { getAuthHeader, searchStocks } from '../api/stockApi';
import { Maximize2, Loader2, X, TrendingUp, LayoutGrid, RefreshCw, Search, Sparkles, ArrowUpRight } from 'lucide-react';
import classNames from 'classnames';

const getTileColor = (rate) => {
    if (rate >= 2.5) return '#b91c1c';
    if (rate >= 1.0) return '#dc2626';
    if (rate > 0.0) return '#e11d48';
    if (rate === 0) return '#475569';
    if (rate <= -2.5) return '#1e40af';
    if (rate <= -1.0) return '#1d4ed8';
    return '#2563eb';
};

const AdminChartDashboard = () => {
    const navigate = useNavigate();
    const [data, setData] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [lastUpdated, setLastUpdated] = useState(null);
    const [activeSector, setActiveSector] = useState(null);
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
                            z: Math.max(1, parseInt(item.trade_amount || 0) / 100),
                            signal: item.ai_signal || 'WAIT'
                        }))
                        .filter(d => d.z > 0)
                        .sort((a, b) => b.z - a.z);
                    setData(processed);
                }
                setLastUpdated(new Date());
            }
        } catch (e) {
            console.error("Treemap Data Fetch Error:", e);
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
        return list;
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
        const cleanName = String(rawText || '').split('(')[0].split('[')[0].trim();
        if (!cleanName) return;
        try {
            const results = await searchStocks(cleanName);
            if (Array.isArray(results) && results.length > 0) {
                const exact = results.find(r => r.name === cleanName) || results[0];
                if (exact?.code) {
                    navigate(`/stock/${exact.code}`, { state: { stockName: exact.name || cleanName, fromLabel: '섹터 트리맵' } });
                }
            }
        } catch (e) {
            console.error("Failed to navigate lead stock:", e);
        }
    };

    const CustomTreemapCell = (props) => {
        const { x, y, width, height, depth, name } = props;
        if (depth === 0 || width <= 6 || height <= 6 || !name) return null;

        const item = filteredData.find(d => d.name === name);
        const rate = item ? item.x : Number(props.rate ?? 0);
        const aiScore = item ? item.y : Number(props.y ?? 50);
        const tradeAmt = item ? item.z : Number(props.z ?? 0);
        const signal = item ? item.signal : (props.signal || 'WAIT');

        const bg = getTileColor(rate);
        const isSelected = activeSector?.name === name;
        const isBuy = signal === 'BUY';
        const showName = width > 52 && height > 30;
        const showRate = width > 52 && height > 46;
        const showMeta = width > 105 && height > 68;
        const titleSize = width > 140 ? 13 : (width > 90 ? 11.5 : 10);
        const maxChars = Math.max(3, Math.floor((width - 8) / (titleSize * 0.9)));
        const shortName = name.length > maxChars ? name.slice(0, maxChars - 1) + '…' : name;

        return (
            <g
                onClick={(e) => {
                    e.stopPropagation();
                    setActiveSector({ name, x: rate, y: aiScore, z: tradeAmt, signal });
                    setLeadStocksInfo(null);
                }}
                style={{ cursor: 'pointer' }}
            >
                <rect
                    x={x + 1}
                    y={y + 1}
                    width={Math.max(0, width - 2)}
                    height={Math.max(0, height - 2)}
                    rx={3}
                    fill={bg}
                    stroke={isSelected ? '#ffffff' : '#0f172a'}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                />
                {showName && (
                    <text
                        x={x + width / 2}
                        y={y + height / 2 - (showRate ? (showMeta ? 13 : 7) : 0)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        stroke="none"
                        fontSize={titleSize}
                        fontWeight="700"
                        fontFamily="Pretendard, -apple-system, BlinkMacSystemFont, sans-serif"
                        style={{ pointerEvents: 'none' }}
                    >
                        {isBuy ? `★ ${shortName}` : shortName}
                    </text>
                )}
                {showRate && (
                    <text
                        x={x + width / 2}
                        y={y + height / 2 + (showMeta ? 4 : 9)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        stroke="none"
                        fontSize={Math.max(9.5, titleSize - 1)}
                        fontWeight="800"
                        fontFamily="Pretendard, -apple-system, BlinkMacSystemFont, sans-serif"
                        style={{ pointerEvents: 'none' }}
                    >
                        {rate > 0 ? `+${rate.toFixed(2)}%` : `${rate.toFixed(2)}%`}
                    </text>
                )}
                {showMeta && (
                    <text
                        x={x + width / 2}
                        y={y + height / 2 + 21}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="rgba(255,255,255,0.85)"
                        stroke="none"
                        fontSize={9.5}
                        fontWeight="600"
                        fontFamily="Pretendard, -apple-system, BlinkMacSystemFont, sans-serif"
                        style={{ pointerEvents: 'none' }}
                    >
                        {isBuy ? `BUY · AI ${aiScore}점` : `AI ${aiScore}점 · ${Math.round(tradeAmt).toLocaleString()}억`}
                    </text>
                )}
            </g>
        );
    };

    const treemapNodes = useMemo(() => {
        return filteredData.map(d => ({
            name: d.name,
            size: d.z,
            rate: d.x,
            y: d.y,
            z: d.z,
            signal: d.signal
        }));
    }, [filteredData]);

    return (
        <div className="flex-1 bg-[var(--theme-bg)] transition-colors duration-500 p-2 lg:p-6 h-full flex flex-col gap-3 lg:gap-4 overflow-hidden relative pb-20 lg:pb-5">
            <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 shrink-0">
                <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2.5">
                        <div className="p-1.5 bg-rose-600/20 rounded-lg border border-rose-500/30">
                            <LayoutGrid className="text-rose-500" size={20} />
                        </div>
                        <h1 className="text-xl lg:text-2xl font-black text-[var(--theme-text)] tracking-tight uppercase italic">Sector Treemap</h1>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                            {filteredData.length}개 업종
                        </span>
                    </div>
                    <p className="text-slate-500 text-[10px] lg:text-xs font-black uppercase tracking-widest opacity-80 italic">
                        타일 크기: 거래대금 · 색상: 등락률 · 노란 테두리: AI BUY 신호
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
                                onClick={() => { setFilterMode(tab.id); setActiveSector(null); }}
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

            <div className="flex-1 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-2xl lg:rounded-3xl p-2 lg:p-4 shadow-2xl relative overflow-hidden flex flex-col">
                {isLoading && data.length === 0 ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-500">
                        <Loader2 size={32} className="animate-spin text-indigo-500" />
                        <span className="text-xs font-bold uppercase tracking-widest">Building Treemap...</span>
                    </div>
                ) : treemapNodes.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-xs text-slate-500 font-bold">
                        조건에 해당하는 업종이 없습니다.
                    </div>
                ) : (
                    <ResponsiveContainer width="100%" height="100%">
                        <Treemap
                            data={treemapNodes}
                            dataKey="size"
                            aspectRatio={4 / 3}
                            stroke="#0b1120"
                            isAnimationActive={false}
                            content={<CustomTreemapCell />}
                        />
                    </ResponsiveContainer>
                )}

                {/* 선택된 업종 상세 + 주도주 TOP 5 플로팅 패널 */}
                {activeSector && (
                    <div className="absolute bottom-4 right-4 z-50 w-[calc(100%-2rem)] sm:w-80 bg-[var(--theme-header)]/95 backdrop-blur-md border border-[var(--theme-border)] p-4 sm:p-5 rounded-2xl shadow-2xl">
                        <button
                            onClick={() => { setActiveSector(null); setLeadStocksInfo(null); }}
                            className="absolute top-3 right-3 text-slate-500 hover:text-[var(--theme-text)] p-1 transition-colors"
                        >
                            <X size={18} />
                        </button>

                        <p className="text-base font-black text-[var(--theme-text)] mb-3 pb-2 border-b border-[var(--theme-border)] pr-8">
                            {activeSector.name}
                        </p>

                        <div className="grid grid-cols-2 gap-2.5 text-[11px] mb-4">
                            <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                                <span className="text-slate-500 font-bold uppercase">등락률</span>
                                <span className={classNames("text-sm font-black", activeSector.x > 0 ? "text-rose-500" : "text-blue-500")}>
                                    {activeSector.x > 0 ? `+${activeSector.x}%` : `${activeSector.x}%`}
                                </span>
                            </div>
                            <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                                <span className="text-slate-500 font-bold uppercase">AI 점수</span>
                                <span className="text-sm font-black text-indigo-400">{activeSector.y}점</span>
                            </div>
                            <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                                <span className="text-slate-500 font-bold uppercase">AI 신호</span>
                                <span className={classNames("text-sm font-black", activeSector.signal === 'BUY' ? "text-amber-400" : (activeSector.signal === 'SELL' ? "text-blue-500" : "text-slate-400"))}>
                                    {activeSector.signal}
                                </span>
                            </div>
                            <div className="bg-[var(--theme-bg)]/60 p-2 rounded-lg border border-[var(--theme-border)]/50 flex flex-col gap-0.5">
                                <span className="text-slate-500 font-bold uppercase">거래대금</span>
                                <span className="text-sm font-black text-[var(--theme-text)] font-mono">{Math.round(activeSector.z).toLocaleString()}억</span>
                            </div>
                        </div>

                        {leadStocksInfo ? (
                            <div className="bg-indigo-600/10 border border-indigo-500/30 p-3 rounded-xl">
                                <h4 className="text-[10px] font-black text-indigo-400 uppercase mb-2 flex items-center gap-1.5">
                                    <TrendingUp size={12} /> 주도주 TOP 5 (클릭 시 차트 이동)
                                </h4>
                                <div className="space-y-1.5">
                                    {leadStocksInfo
                                        .split(/,\s*(?![^(]*\))/)
                                        .map(s => s.trim())
                                        .filter(Boolean)
                                        .map((s, idx) => {
                                            const m = s.match(/^(.+?)\(([^)]+)\)$/);
                                            const stockLabel = (m ? m[1] : s).trim();
                                            const rateLabel = m ? m[2].trim() : '';
                                            const isPos = rateLabel.startsWith('+');
                                            const isNeg = rateLabel.startsWith('-');
                                            const isValidStock = stockLabel.length > 0 && !/^\d+$/.test(stockLabel);
                                            return (
                                                <button
                                                    key={idx}
                                                    type="button"
                                                    disabled={!isValidStock}
                                                    onClick={() => isValidStock && handleLeadStockClick(stockLabel)}
                                                    className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-[var(--theme-text)] hover:text-indigo-400 font-bold px-1.5 py-1 rounded-lg hover:bg-indigo-500/10 transition-colors disabled:opacity-50 disabled:cursor-default"
                                                >
                                                    <span className="flex items-center gap-2 min-w-0 truncate">
                                                        <span className="w-4 h-4 shrink-0 bg-indigo-600/30 text-[9px] flex items-center justify-center rounded-full text-indigo-300 font-black">{idx + 1}</span>
                                                        <span className="truncate">{stockLabel}</span>
                                                    </span>
                                                    <span className="flex items-center gap-1 shrink-0">
                                                        {rateLabel && (
                                                            <span className={classNames(
                                                                "font-mono text-[10.5px] font-black",
                                                                isPos ? "text-rose-400" : isNeg ? "text-blue-400" : "text-slate-400"
                                                            )}>
                                                                {rateLabel}
                                                            </span>
                                                        )}
                                                        {isValidStock && <ArrowUpRight size={12} className="opacity-60" />}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                </div>
                            </div>
                        ) : (
                            <button
                                onClick={() => fetchLeadStocks(activeSector.name)}
                                disabled={isFetchingLead}
                                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black rounded-xl transition-all shadow-lg shadow-indigo-600/20 flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                                {isFetchingLead ? <Loader2 size={14} className="animate-spin" /> : <Maximize2 size={14} />}
                                상세 주도주 보기
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default AdminChartDashboard;
