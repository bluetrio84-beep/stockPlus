import React from 'react';
import StockListItem from './StockListItem';
import ChartWidget from './ChartWidget';
import NewsFeed from './NewsFeed';
import { getMarketDisplay } from '../utils/stockUtils';
import classNames from 'classnames';
import { Plus, Trash2, Repeat, Search, Bot, ArrowUpRight } from 'lucide-react';

const STYLE_LABELS = {
    SCALP: { label: '단타', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
    SWING: { label: '스윙', cls: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30' },
    MID: { label: '중기', cls: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30' },
    LONG: { label: '장기', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
};

const Dashboard_Desktop = ({
    displayStocks, selectedStock, news, kisVtsData,
    searchKeyword, searchResults, isEditMode, globalMarketMode, activeWatchlistTab, currentPeriod,
    handleSearch, handleSearchResultClick, confirmDelete, setGlobalMarketMode, setIsEditMode,
    setActiveWatchlistTab, setCurrentPeriod, navigate, onToggleFavorite
}) => {
    const marketInfo = getMarketDisplay(globalMarketMode);
    const kisSummary = kisVtsData?.summary || {};
    const kisHoldings = Array.isArray(kisVtsData?.holdings) ? kisVtsData.holdings : [];
    const totalAssets = Number(kisSummary.totalAssets || 0);
    const evalPnl = Number(kisSummary.evalPnl || 0);
    const purchaseTotal = Number(kisSummary.purchaseTotal || 0);
    const evalReturnPct = purchaseTotal > 0 ? (evalPnl / purchaseTotal) * 100 : 0;

    return (
        <div className="hidden lg:grid grid-cols-12 gap-4 h-full p-4 overflow-hidden">
            <div className="col-span-3 h-full flex flex-col bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl shadow-xl overflow-hidden">
                <div className="p-3 border-b border-[var(--theme-border)] flex items-center justify-between">
                    <h2 className="font-bold text-[var(--theme-text)] transition-colors">관심종목</h2>
                    <div className="flex items-center gap-1.5">
                        <button onClick={() => setGlobalMarketMode(m => m === 'J' ? 'NX' : (m === 'NX' ? 'UN' : 'J'))} className={classNames("flex items-center gap-1 text-[10px] font-black px-2 py-1 rounded-lg border transition-all shadow-sm cursor-pointer", marketInfo.colorClass.replace('600/10', '600/20'))}><Repeat size={10} /> {marketInfo.name}</button>
                        <button onClick={() => setIsEditMode(!isEditMode)} className={classNames("p-1.5 rounded-lg text-xs font-bold transition-all", { "bg-red-500 text-white": isEditMode, "bg-slate-800 text-slate-400 hover:text-white": !isEditMode })}>
                            {isEditMode ? '완료' : '편집'}
                        </button>
                        {isEditMode && <button onClick={(e) => confirmDelete(e, 'ALL')} className="p-1.5 bg-red-500/20 text-red-500 rounded-lg text-xs font-bold transition-colors">전체삭제</button>}
                    </div>
                </div>
                <div className="p-2 border-b border-[var(--theme-border)] relative">
                    <div className="relative">
                        <input type="text" value={searchKeyword} onChange={(e) => handleSearch(e.target.value)} placeholder="종목명 또는 코드 검색..." className="w-full bg-[var(--theme-bg)] text-[var(--theme-text)] text-sm px-3 py-2 pr-8 rounded-lg border border-[var(--theme-border)] focus:outline-none focus:border-indigo-500 transition-colors" />
                        <Search className="absolute right-2.5 top-2.5 text-slate-500" size={16} />
                    </div>
                    {searchResults.length > 0 && (
                        <div className="absolute left-2 right-2 top-full mt-1 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-lg shadow-2xl z-50 max-h-60 overflow-y-auto">
                            {searchResults.map(s => (
                                <div key={s.code} onClick={() => handleSearchResultClick(s)} className="p-2.5 hover:bg-[var(--theme-bg)] cursor-pointer flex items-center justify-between border-b border-[var(--theme-border)]/50 last:border-0">
                                    <div>
                                        <div className="font-bold text-xs text-[var(--theme-text)]">{s.name}</div>
                                        <div className="text-[10px] text-slate-500">{s.code}</div>
                                    </div>
                                    <Plus className="text-indigo-400" size={14} />
                                </div>
                            ))}
                        </div>
                    )}
                </div>
                <div className="flex border-b border-[var(--theme-border)] bg-[var(--theme-header)]/30">
                    {[1, 2, 3, 4, 5].map(id => <button key={id} onClick={() => setActiveWatchlistTab(id)} className={classNames("flex-1 py-2 text-xs font-bold transition-all", { "text-[var(--theme-text)] border-b-2 border-indigo-500 bg-[var(--theme-bg)]/50": activeWatchlistTab === id, "text-slate-500 hover:text-[var(--theme-text)]": activeWatchlistTab !== id })}>관심 {id}</button>)}
                </div>
                <div className="flex-1 overflow-y-auto custom-scrollbar">
                    {displayStocks.map(s => (
                        <div key={`${s.code}-${s.exchangeCode}`} className="relative group">
                            <StockListItem stock={s} isSelected={selectedStock?.code === s.code} onStockClick={(st) => navigate(`/stock/${st.code}`)} onToggleFavorite={onToggleFavorite} />
                            {isEditMode && <button onClick={(e) => confirmDelete(e, s.code)} className="absolute right-2 top-1/2 -translate-y-1/2 bg-red-500/20 text-red-500 p-1.5 rounded-full z-10 transition-colors"><Trash2 size={14} /></button>}
                        </div>
                    ))}
                </div>
            </div>
            <div className="col-span-6 h-full flex flex-col overflow-hidden">
                 {selectedStock ? <ChartWidget stock={selectedStock} onPeriodChange={setCurrentPeriod} currentPeriod={currentPeriod} onExchangeChange={() => setGlobalMarketMode(m => m === 'J' ? 'NX' : (m === 'NX' ? 'UN' : 'J'))} marketMode={globalMarketMode} /> : <div className="h-full flex flex-col items-center justify-center bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl text-slate-500"><Search size={48} className="mb-4 opacity-20" /><p>종목을 선택하세요.</p></div>}
            </div>
            <div className="col-span-3 h-full flex flex-col gap-4 overflow-hidden">
                {/* KIS 모의투자·보유종목 요약 카드 */}
                <div className="h-[38%] bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl shadow-xl overflow-hidden flex flex-col">
                    <div
                        onClick={() => navigate('/paper-trading')}
                        className="p-3 border-b border-[var(--theme-border)] flex items-center justify-between cursor-pointer group bg-gradient-to-r from-indigo-600/15 via-[var(--theme-header)] to-cyan-500/10"
                    >
                        <div className="flex items-center gap-2">
                            <Bot className="text-indigo-400" size={16} />
                            <h3 className="font-bold text-[var(--theme-text)] text-sm tracking-tight">KIS AI 모의투자</h3>
                            <span className={classNames(
                                "px-1.5 py-0.5 rounded-full text-[9px] font-black border",
                                kisVtsData?.autoTradeEnabled
                                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                                    : "bg-slate-600/20 text-slate-400 border-slate-500/30"
                            )}>
                                {kisVtsData?.autoTradeEnabled ? 'AUTO ON' : 'AUTO OFF'}
                            </span>
                        </div>
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--theme-point)] bg-[var(--theme-point)]/10 border border-[var(--theme-point)]/25 px-2 py-0.5 rounded-md group-hover:bg-[var(--theme-point)]/20 transition-colors">
                            관리
                            <ArrowUpRight size={12} />
                        </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 px-3 py-2.5 border-b border-[var(--theme-border)]/60 bg-[var(--theme-bg)]/30 tabular-nums shrink-0">
                        <div>
                            <div className="text-[10px] text-slate-400 font-semibold">총 평가자산</div>
                            <div className="text-xs font-black text-[var(--theme-text)] truncate">
                                {totalAssets > 0 ? `${Math.round(totalAssets).toLocaleString()}원` : '-'}
                            </div>
                        </div>
                        <div>
                            <div className="text-[10px] text-slate-400 font-semibold">평가손익</div>
                            <div className={classNames(
                                "text-xs font-black truncate",
                                evalPnl > 0 ? "text-trade-up" : evalPnl < 0 ? "text-trade-down" : "text-slate-300"
                            )}>
                                {evalPnl > 0 ? `+${Math.round(evalPnl).toLocaleString()}` : Math.round(evalPnl).toLocaleString()}원
                                <span className="text-[10px] ml-0.5">({evalReturnPct >= 0 ? '+' : ''}{evalReturnPct.toFixed(2)}%)</span>
                            </div>
                        </div>
                        <div className="text-right">
                            <div className="text-[10px] text-slate-400 font-semibold">보유 종목</div>
                            <div className="text-xs font-black text-indigo-400">{kisHoldings.length}종목</div>
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                        {kisHoldings.length > 0 ? (
                            kisHoldings.map((h) => {
                                const rt = Number(h.returnRate || 0);
                                const st = STYLE_LABELS[h.tradeStyle] || STYLE_LABELS.SWING;
                                return (
                                    <button
                                        key={h.stockCode}
                                        type="button"
                                        onClick={() => navigate(`/stock/${h.stockCode}`, { state: { stockName: h.stockName } })}
                                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[var(--theme-bg)]/50 hover:bg-[var(--theme-bg)] border border-[var(--theme-border)]/50 hover:border-indigo-500/40 transition-all text-left cursor-pointer"
                                    >
                                        <div className="min-w-0 flex items-center gap-1.5">
                                            <span className={classNames("px-1.5 py-0.5 rounded text-[9px] font-black border shrink-0", st.cls)}>
                                                {st.label}
                                            </span>
                                            <span className="text-xs font-bold text-[var(--theme-text)] truncate">{h.stockName}</span>
                                        </div>
                                        <div className="text-right tabular-nums shrink-0">
                                            <span className={classNames(
                                                "text-xs font-black",
                                                rt > 0 ? "text-trade-up" : rt < 0 ? "text-trade-down" : "text-slate-400"
                                            )}>
                                                {rt > 0 ? `+${rt.toFixed(2)}%` : `${rt.toFixed(2)}%`}
                                            </span>
                                            <span className="text-[10px] text-slate-500 ml-1.5">{h.quantity}주</span>
                                        </div>
                                    </button>
                                );
                            })
                        ) : (
                            <div className="h-full flex flex-col items-center justify-center text-center px-3 py-4 text-slate-500">
                                <p className="text-xs font-semibold">보유 중인 KIS 모의투자 종목이 없습니다</p>
                                <p className="text-[10px] text-slate-500/80 mt-1">평일 09:00~15:30 AI 자동매수 대기 중</p>
                            </div>
                        )}
                    </div>
                </div>
                <div className="flex-1 min-h-0 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl shadow-xl overflow-hidden"><NewsFeed news={news} /></div>
            </div>
        </div>
    );
};

export default Dashboard_Desktop;
