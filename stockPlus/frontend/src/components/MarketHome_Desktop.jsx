import React from 'react';
import classNames from 'classnames';
import {
    Activity, ArrowUpRight, ArrowDownRight, Bot, Building2, Calendar, ChevronRight,
    FileText, Globe2, Newspaper, RefreshCw, Sparkles, TrendingUp, BarChart3, CandlestickChart, LineChart
} from 'lucide-react';
import { MARKET_HOME_SYMBOLS } from './useMarketHome';
import MarketHomeChart from './MarketHomeChart';
import { extractInsightHeadline, formatMacroValue, formatRateValue, getPriceTrend } from './marketHomeUtils';

const renderInsightLines = (text) => {
    if (!text) return null;
    return String(text).split('\n').map((line, i) => (
        <div key={i} className="mb-1.5 text-xs leading-relaxed text-[var(--theme-text)]/90 font-medium">
            {line.split(/(\*\*.*?\*\*)/g).map((part, j) =>
                part.startsWith('**') && part.endsWith('**')
                    ? <strong key={j} className="text-[var(--theme-point)] font-bold">{part.slice(2, -2)}</strong>
                    : part
            )}
        </div>
    ));
};

const TickerCard = ({ item, priceObj, isSelected, onClick }) => {
    const { isUp, isDown } = getPriceTrend(priceObj);
    const rateText = priceObj ? formatRateValue(priceObj.changeRate) : '--';
    const priceText = priceObj ? formatMacroValue(priceObj.currentPrice, item.unit) : '로딩중';

    return (
        <button
            onClick={onClick}
            className={classNames(
                'group relative text-left rounded-2xl p-4 border transition-all duration-200 overflow-hidden',
                'bg-[var(--theme-header)]/90 backdrop-blur-md hover:-translate-y-0.5',
                isSelected
                    ? 'border-indigo-500/80 ring-2 ring-indigo-500/30 shadow-[0_10px_30px_-10px_rgba(99,102,241,0.45)]'
                    : 'border-[var(--theme-border)] hover:border-indigo-500/40 shadow-sm'
            )}
        >
            <div className="flex items-center justify-between gap-2 mb-2">
                <div className="min-w-0">
                    <div className="text-[11px] font-bold text-slate-400 tracking-wide uppercase truncate">{item.subLabel}</div>
                    <div className="text-sm font-black text-[var(--theme-text)] truncate">{item.label}</div>
                </div>
                <span className={classNames(
                    'inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-black tabular-nums shrink-0',
                    isUp ? 'bg-rose-500/15 text-rose-400' : isDown ? 'bg-blue-500/15 text-blue-400' : 'bg-slate-500/15 text-slate-400'
                )}>
                    {isUp && <ArrowUpRight size={12} />}
                    {isDown && <ArrowDownRight size={12} />}
                    {rateText}
                </span>
            </div>
            <div className="text-lg font-black tracking-tight tabular-nums text-[var(--theme-text)]">
                {priceText}
            </div>
            {isSelected && (
                <div className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-indigo-500 via-cyan-400 to-indigo-500" />
            )}
        </button>
    );
};

const MarketHomeDesktop = ({ logic }) => {
    const {
        navigate, prices, selectedSymbol, setSelectedSymbol,
        chartData, chartType, setChartType, isChartLoading,
        insight, news, realEstateNews, newsTab, setNewsTab,
        realEstateSummary, realEstateTop, topLeaders, topSectors,
        latestMagazine, calendarEvents,
        lastUpdated, isRefreshing, handleManualRefresh,
        isRefreshingInsight, handleRefreshInsight
    } = logic;

    const selectedPrice = prices[selectedSymbol.code];
    const selectedTrend = getPriceTrend(selectedPrice);

    return (
        <div className="max-w-[1600px] mx-auto px-6 py-6 space-y-6">
            {/* Hero Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-indigo-600/15 via-cyan-500/10 to-transparent border border-[var(--theme-border)] rounded-2xl px-6 py-4 backdrop-blur-md">
                <div className="flex items-center gap-4">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-indigo-500/25">
                        <Globe2 size={22} className="text-white" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2.5">
                            <h1 className="text-xl font-black tracking-tight text-[var(--theme-text)]">글로벌 종합 시황 허브</h1>
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                                15s LIVE
                            </span>
                        </div>
                        <p className="text-xs text-slate-400 font-medium mt-0.5">
                            국내외 핵심 지수 · 환율 · 원자재 · 부동산 · AI 시장 분석을 한눈에 확인하세요
                            {lastUpdated && ` · 최근 갱신 ${lastUpdated.toLocaleTimeString('ko-KR')}`}
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2.5">
                    <button
                        onClick={handleManualRefresh}
                        disabled={isRefreshing}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border border-[var(--theme-border)] bg-[var(--theme-header)] hover:border-indigo-500/50 transition-all cursor-pointer"
                    >
                        <RefreshCw size={14} className={classNames({ 'animate-spin': isRefreshing })} />
                        새로고침
                    </button>
                    <button
                        onClick={() => navigate('/paper-trading')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25 transition-all cursor-pointer"
                    >
                        <Bot size={14} />
                        AI 모의투자
                    </button>
                    <button
                        onClick={() => navigate('/trading')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-gradient-to-r from-indigo-600 to-cyan-600 text-white shadow-lg shadow-indigo-600/25 hover:brightness-110 transition-all cursor-pointer"
                    >
                        <TrendingUp size={14} />
                        내 종목 트레이딩
                        <ChevronRight size={14} />
                    </button>
                </div>
            </div>

            {/* Section 1: Macro & Global Ticker Grid */}
            <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                    {[...MARKET_HOME_SYMBOLS.korea, ...MARKET_HOME_SYMBOLS.us].map((item) => (
                        <TickerCard
                            key={item.code}
                            item={item}
                            priceObj={prices[item.code]}
                            isSelected={selectedSymbol.code === item.code}
                            onClick={() => setSelectedSymbol(item)}
                        />
                    ))}
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                    {MARKET_HOME_SYMBOLS.macro.map((item) => (
                        <TickerCard
                            key={item.code}
                            item={item}
                            priceObj={prices[item.code]}
                            isSelected={selectedSymbol.code === item.code}
                            onClick={() => setSelectedSymbol(item)}
                        />
                    ))}
                </div>
            </div>

            {/* Section 2: Main Bento Grid */}
            <div className="grid grid-cols-12 gap-6">
                {/* Left 8 Cols: Interactive Chart + Top Leaders */}
                <div className="col-span-8 space-y-6">
                    <div className="bg-[var(--theme-header)]/95 border border-[var(--theme-border)] rounded-2xl p-6 shadow-xl">
                        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-indigo-500/15 text-indigo-400">
                                        {selectedSymbol.subLabel}
                                    </span>
                                    <h2 className="text-xl font-black text-[var(--theme-text)]">{selectedSymbol.label}</h2>
                                </div>
                                <div className="flex items-baseline gap-3 mt-1.5 tabular-nums">
                                    <span className="text-3xl font-black text-[var(--theme-text)]">
                                        {selectedPrice ? formatMacroValue(selectedPrice.currentPrice, selectedSymbol.unit) : '--'}
                                    </span>
                                    {selectedPrice && (
                                        <span className={classNames(
                                            'text-sm font-black',
                                            selectedTrend.isUp ? 'text-rose-400' : selectedTrend.isDown ? 'text-blue-400' : 'text-slate-400'
                                        )}>
                                            {selectedTrend.sign}{selectedPrice.change} ({formatRateValue(selectedPrice.changeRate)})
                                        </span>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-3">
                                {selectedPrice && (
                                    <div className="hidden xl:flex items-center gap-4 text-xs text-slate-400 bg-[var(--theme-bg)]/60 px-3.5 py-2 rounded-xl border border-[var(--theme-border)] tabular-nums">
                                        <span>고가 <strong className="text-rose-400">{formatMacroValue(selectedPrice.high, selectedSymbol.unit)}</strong></span>
                                        <span>저가 <strong className="text-blue-400">{formatMacroValue(selectedPrice.low, selectedSymbol.unit)}</strong></span>
                                    </div>
                                )}
                                <div className="flex bg-[var(--theme-bg)] p-1 rounded-xl border border-[var(--theme-border)]">
                                    <button
                                        onClick={() => setChartType('area')}
                                        className={classNames(
                                            'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                                            chartType === 'area' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-[var(--theme-text)]'
                                        )}
                                    >
                                        <LineChart size={14} /> 라인
                                    </button>
                                    <button
                                        onClick={() => setChartType('candle')}
                                        className={classNames(
                                            'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                                            chartType === 'candle' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-[var(--theme-text)]'
                                        )}
                                    >
                                        <CandlestickChart size={14} /> 캔들
                                    </button>
                                </div>
                            </div>
                        </div>

                        {isChartLoading ? (
                            <div className="h-[340px] flex items-center justify-center text-sm font-bold text-slate-400">
                                차트 데이터를 불러오는 중...
                            </div>
                        ) : chartData.length === 0 ? (
                            <div className="h-[340px] flex items-center justify-center text-sm font-bold text-slate-400">
                                표시할 차트 데이터가 없습니다.
                            </div>
                        ) : (
                            <MarketHomeChart
                                data={chartData}
                                chartType={chartType}
                                height={340}
                                isPositive={!selectedTrend.isDown}
                            />
                        )}
                    </div>

                    {/* Top KOSPI Leaders */}
                    <div className="bg-[var(--theme-header)]/95 border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2">
                                <BarChart3 size={16} className="text-cyan-400" />
                                국내 증시 시가총액 주도주 TOP 5
                            </h3>
                            <button
                                onClick={() => navigate('/market-cap')}
                                className="text-xs font-bold text-indigo-400 hover:underline flex items-center gap-0.5 cursor-pointer"
                            >
                                전체 순위 <ChevronRight size={14} />
                            </button>
                        </div>
                        <div className="grid grid-cols-5 gap-3">
                            {topLeaders.length > 0 ? topLeaders.map((stock, idx) => {
                                const code = stock.itemCode || stock.stockCode;
                                const rawPrice = String(stock.currentPrice || stock.closePrice || '0').replace(/,/g, '');
                                const rate = parseFloat(String(stock.changeRate || stock.fluctuationsRatio || '0').replace(/,/g, ''));
                                const isUp = rate > 0;
                                const isDown = rate < 0;
                                return (
                                    <button
                                        key={code || idx}
                                        onClick={() => navigate(`/stock/${code}`)}
                                        className="text-left p-3.5 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)] hover:border-indigo-500/50 transition-all cursor-pointer"
                                    >
                                        <div className="text-[10px] font-black text-slate-400 mb-1">#{idx + 1} · {code}</div>
                                        <div className="text-sm font-black text-[var(--theme-text)] truncate">{stock.stockName}</div>
                                        <div className="mt-2 flex items-center justify-between tabular-nums">
                                            <span className="text-xs font-bold text-[var(--theme-text)]">
                                                {Number(rawPrice || 0).toLocaleString()}원
                                            </span>
                                            <span className={classNames(
                                                'text-xs font-black',
                                                isUp ? 'text-rose-400' : isDown ? 'text-blue-400' : 'text-slate-400'
                                            )}>
                                                {rate > 0 ? `+${rate.toFixed(2)}%` : `${rate.toFixed(2)}%`}
                                            </span>
                                        </div>
                                    </button>
                                );
                            }) : (
                                <div className="col-span-5 text-center py-6 text-xs text-slate-400">주도주 데이터를 불러오는 중...</div>
                            )}
                        </div>
                    </div>

                    {/* 3rd Tier: Daily Report Magazine Summary + Upcoming Market Calendar */}
                    <div className="grid grid-cols-12 gap-6 items-stretch">
                        {/* Daily Report Magazine Card (7 cols) */}
                        <div
                            onClick={() => navigate('/admin/magazine')}
                            className="col-span-7 cursor-pointer bg-[var(--theme-header)]/95 border border-[var(--theme-border)] hover:border-amber-500/50 rounded-2xl p-5 shadow-lg transition-all flex flex-col justify-between gap-3"
                        >
                            <div>
                                <div className="flex items-center justify-between gap-2 mb-3">
                                    <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2 min-w-0">
                                        <FileText size={16} className="text-amber-400 shrink-0" />
                                        <span className="truncate">DAILY REPORT MAGAZINE</span>
                                        {latestMagazine?.reportDate && (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0 tabular-nums">
                                                {latestMagazine.reportDate} · {latestMagazine.reportCount || 0}건
                                            </span>
                                        )}
                                    </h3>
                                    <span className="text-xs font-bold text-amber-400 hover:underline flex items-center gap-0.5 shrink-0">
                                        매거진 보기 <ChevronRight size={14} />
                                    </span>
                                </div>

                                {latestMagazine ? (
                                    <div className="flex items-start gap-4">
                                        <div className="flex-1 min-w-0 space-y-2.5">
                                            <div className="text-sm font-black text-[var(--theme-text)] leading-snug line-clamp-2">
                                                {latestMagazine.summary?.title || latestMagazine.title}
                                            </div>
                                            {latestMagazine.summary?.oneLineSummary && (
                                                <div className="text-xs font-medium text-[var(--theme-text)]/80 bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]/70 rounded-xl px-3 py-2 leading-relaxed line-clamp-3">
                                                    “{latestMagazine.summary.oneLineSummary}”
                                                </div>
                                            )}
                                            {(latestMagazine.summary?.globalBriefing?.highlights || []).length > 0 && (
                                                <ul className="space-y-1 text-[11px] text-slate-400">
                                                    {latestMagazine.summary.globalBriefing.highlights.slice(0, 2).map((h, i) => (
                                                        <li key={i} className="truncate">• {h}</li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                        {latestMagazine.summary?.cardImages?.[0] && (
                                            <img
                                                src={latestMagazine.summary.cardImages[0]}
                                                alt="데일리 인포그래픽"
                                                loading="lazy"
                                                className="w-28 h-36 rounded-xl object-cover shrink-0 border border-[var(--theme-border)] bg-slate-950 shadow"
                                            />
                                        )}
                                    </div>
                                ) : (
                                    <div className="py-8 text-center text-xs text-slate-400 bg-[var(--theme-bg)]/40 rounded-xl border border-dashed border-[var(--theme-border)]">
                                        최신 데일리 리포트 매거진이 없거나 관리자 로그인이 필요합니다.
                                    </div>
                                )}
                            </div>

                            {/* 추천 종목 미니 칩 */}
                            {(latestMagazine?.summary?.topPicks?.rows || []).length > 0 && (
                                <div className="pt-2.5 border-t border-[var(--theme-border)]/60">
                                    <div className="text-[10px] font-black text-slate-400 mb-1.5">오늘의 추천 TOP PICKS</div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {latestMagazine.summary.topPicks.rows.slice(0, 6).map((r, idx) => (
                                            <span
                                                key={idx}
                                                className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/25 truncate max-w-[140px]"
                                            >
                                                {r.stock}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Upcoming Market Calendar Card (5 cols) */}
                        <div className="col-span-5 bg-[var(--theme-header)]/95 border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg flex flex-col">
                            <div className="flex items-center justify-between gap-2 mb-3">
                                <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2 min-w-0">
                                    <Calendar size={16} className="text-emerald-400 shrink-0" />
                                    <span className="truncate">주요 증시 캘린더</span>
                                </h3>
                                <button
                                    onClick={() => navigate('/market-cap')}
                                    className="text-xs font-bold text-emerald-400 hover:underline flex items-center gap-0.5 cursor-pointer shrink-0"
                                >
                                    전체 일정 <ChevronRight size={14} />
                                </button>
                            </div>
                            <div className="space-y-2 flex-1">
                                {calendarEvents.length > 0 ? calendarEvents.slice(0, 5).map((ev, idx) => (
                                    <div
                                        key={idx}
                                        className="p-2.5 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]/70 flex items-start justify-between gap-2"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className={classNames(
                                                    'px-1.5 py-0.5 rounded text-[9.5px] font-black border',
                                                    ev.impact === 'HIGH'
                                                        ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                                        : 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
                                                )}>
                                                    {ev.category}
                                                </span>
                                                <span className="text-[10.5px] font-bold text-amber-400 tabular-nums">{ev.date}</span>
                                                {ev.dDay && (
                                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[9.5px] font-black tabular-nums">
                                                        {ev.dDay}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-xs font-bold text-[var(--theme-text)] leading-snug line-clamp-1">
                                                {ev.title}
                                            </div>
                                        </div>
                                        {ev.impact === 'HIGH' && (
                                            <span className="text-[9.5px] font-black text-rose-400 shrink-0 mt-0.5">핵심</span>
                                        )}
                                    </div>
                                )) : (
                                    <div className="py-8 text-center text-xs text-slate-400">증시 일정을 불러오는 중...</div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Today's Leading Sectors TOP 5 Strip (links to SECTOR TREEMAP) */}
                    {topSectors.length > 0 && (
                        <div className="bg-[var(--theme-header)]/95 border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg">
                            <div className="flex items-center justify-between mb-3">
                                <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2">
                                    <TrendingUp size={16} className="text-rose-400" />
                                    오늘의 강세 업종 TOP 5
                                </h3>
                                <button
                                    onClick={() => navigate('/admin/chart')}
                                    className="text-xs font-bold text-rose-400 hover:underline flex items-center gap-0.5 cursor-pointer"
                                >
                                    SECTOR TREEMAP <ChevronRight size={14} />
                                </button>
                            </div>
                            <div className="grid grid-cols-5 gap-3">
                                {topSectors.map((sec, idx) => {
                                    const rate = parseFloat(sec.change_rate || 0);
                                    const leadList = String(sec.lead_stocks || '')
                                        .split(/,\s*(?![^(]*\))/)
                                        .map((s) => s.trim())
                                        .filter(Boolean)
                                        .slice(0, 2)
                                        .map((s) => s.replace(/\([^)]*\)$/, '').trim());
                                    return (
                                        <button
                                            key={sec.industry_name || idx}
                                            onClick={() => navigate('/admin/chart')}
                                            className="text-left p-3 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)] hover:border-rose-500/50 transition-all cursor-pointer"
                                        >
                                            <div className="flex items-center justify-between gap-1 mb-1">
                                                <span className="text-[10px] font-black text-slate-400">#{idx + 1}</span>
                                                <span className={classNames(
                                                    'text-xs font-black tabular-nums',
                                                    rate > 0 ? 'text-rose-400' : rate < 0 ? 'text-blue-400' : 'text-slate-400'
                                                )}>
                                                    {rate > 0 ? `+${rate.toFixed(2)}%` : `${rate.toFixed(2)}%`}
                                                </span>
                                            </div>
                                            <div className="text-xs font-black text-[var(--theme-text)] truncate">{sec.industry_name}</div>
                                            <div className="text-[10px] text-slate-400 truncate mt-1">
                                                {leadList.length > 0 ? leadList.join(' · ') : '-'}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* Right 4 Cols: AI Insight + Real Estate + News */}
                <div className="col-span-4 flex flex-col gap-6 min-h-0">
                    {/* AI Market Insight Card */}
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[340px]">
                        <div
                            onClick={() => navigate('/insight')}
                            className="relative p-3.5 border-b border-[var(--theme-border)] flex items-center justify-between cursor-pointer group overflow-hidden shrink-0"
                        >
                            <img src="/images/insight/insight_hero_bull.jpg" alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 group-hover:opacity-30 group-hover:scale-105 transition-all duration-500" />
                            <div className="absolute inset-0 bg-gradient-to-r from-[var(--theme-header)] via-[var(--theme-header)]/85 to-transparent" />
                            <div className="relative flex items-center gap-2">
                                <Sparkles className="text-amber-400" size={16} />
                                <h3 className="font-bold text-[var(--theme-text)] text-sm tracking-tight">AI Market Insight</h3>
                            </div>
                            <div className="relative flex items-center gap-1.5">
                                <button
                                    onClick={(e) => { e.stopPropagation(); handleRefreshInsight(); }}
                                    disabled={isRefreshingInsight}
                                    title="AI 분석 즉시 새로고침"
                                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800/70 transition-all disabled:opacity-50"
                                >
                                    <RefreshCw size={13} className={isRefreshingInsight ? 'animate-spin text-amber-400' : ''} />
                                </button>
                                <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--theme-point)] bg-[var(--theme-point)]/10 border border-[var(--theme-point)]/25 px-2 py-0.5 rounded-md group-hover:bg-[var(--theme-point)]/20 transition-colors">
                                    상세
                                    <ArrowUpRight size={12} />
                                </span>
                            </div>
                        </div>
                        <div
                            onClick={() => navigate('/insight')}
                            className="p-3.5 overflow-y-auto custom-scrollbar flex-1 bg-[var(--theme-header)] cursor-pointer hover:bg-[var(--theme-bg)]/20 transition-colors"
                        >
                            {renderInsightLines(insight?.insightText) || (
                                <div className="text-slate-500 text-xs italic">요약을 불러오는 중입니다...</div>
                            )}
                        </div>
                    </div>

                    {/* Real Estate Summary Card */}
                    <div
                        onClick={() => navigate('/real-estate')}
                        className="cursor-pointer bg-[var(--theme-header)]/95 border border-[var(--theme-border)] hover:border-emerald-500/40 rounded-2xl p-5 shadow-lg transition-all"
                    >
                        <div className="flex items-center justify-between mb-3">
                            <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2">
                                <Building2 size={16} className="text-emerald-400" />
                                국내 부동산 주간 동향 (KB)
                            </h3>
                            <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-0.5">
                                상세 분석 <ChevronRight size={14} />
                            </span>
                        </div>
                        {realEstateSummary ? (
                            <div className="grid grid-cols-3 gap-2 mb-3 tabular-nums">
                                <div className="p-2.5 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]">
                                    <div className="text-[10px] text-slate-400 font-bold">전국</div>
                                    <div className={classNames('text-sm font-black', Number(realEstateSummary.nation_rate) > 0 ? 'text-rose-400' : Number(realEstateSummary.nation_rate) < 0 ? 'text-blue-400' : 'text-[var(--theme-text)]')}>
                                        {realEstateSummary.nation_rate !== undefined ? `${Number(realEstateSummary.nation_rate) > 0 ? '+' : ''}${Number(realEstateSummary.nation_rate).toFixed(2)}%` : '-'}
                                    </div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]">
                                    <div className="text-[10px] text-slate-400 font-bold">서울</div>
                                    <div className={classNames('text-sm font-black', Number(realEstateSummary.seoul_rate) > 0 ? 'text-rose-400' : Number(realEstateSummary.seoul_rate) < 0 ? 'text-blue-400' : 'text-[var(--theme-text)]')}>
                                        {realEstateSummary.seoul_rate !== undefined ? `${Number(realEstateSummary.seoul_rate) > 0 ? '+' : ''}${Number(realEstateSummary.seoul_rate).toFixed(2)}%` : '-'}
                                    </div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]">
                                    <div className="text-[10px] text-slate-400 font-bold">수도권</div>
                                    <div className={classNames('text-sm font-black', Number(realEstateSummary.capital_rate) > 0 ? 'text-rose-400' : Number(realEstateSummary.capital_rate) < 0 ? 'text-blue-400' : 'text-[var(--theme-text)]')}>
                                        {realEstateSummary.capital_rate !== undefined ? `${Number(realEstateSummary.capital_rate) > 0 ? '+' : ''}${Number(realEstateSummary.capital_rate).toFixed(2)}%` : '-'}
                                    </div>
                                </div>
                            </div>
                        ) : null}
                        <div className="space-y-1.5">
                            {realEstateTop.slice(0, 3).map((area, idx) => {
                                const rate = Number(area.fluctuation_rate ?? area.changeRate ?? 0);
                                return (
                                    <div key={idx} className="flex items-center justify-between text-xs py-1 border-b border-[var(--theme-border)]/40 last:border-0">
                                        <span className="font-bold text-[var(--theme-text)]/90 truncate">{area.region_name || area.regionName || area.areaName}</span>
                                        <span className="font-black text-rose-400 tabular-nums">+{rate.toFixed(2)}%</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Naver Finance & Real Estate Main News (Tab Switch) */}
                    <div className="bg-[var(--theme-header)]/95 border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg flex-1 flex flex-col min-h-0">
                        <div className="flex items-center justify-between gap-2 mb-3">
                            <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2 min-w-0">
                                <Newspaper size={16} className="text-emerald-400 shrink-0" />
                                <span className="truncate">오늘의 증시·부동산 주요뉴스</span>
                            </h3>
                            <div className="inline-flex rounded-lg bg-[var(--theme-bg)] p-0.5 border border-[var(--theme-border)] shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setNewsTab('stock')}
                                    className={classNames(
                                        'px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer',
                                        newsTab === 'stock'
                                            ? 'bg-emerald-500 text-white shadow'
                                            : 'text-slate-400 hover:text-[var(--theme-text)]'
                                    )}
                                >
                                    증시 {news.length}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setNewsTab('realestate')}
                                    className={classNames(
                                        'px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer',
                                        newsTab === 'realestate'
                                            ? 'bg-indigo-500 text-white shadow'
                                            : 'text-slate-400 hover:text-[var(--theme-text)]'
                                    )}
                                >
                                    부동산 {realEstateNews.length}
                                </button>
                            </div>
                        </div>
                        <div className="space-y-2.5 flex-1 basis-0 min-h-[420px] overflow-y-auto custom-scrollbar pr-0.5">
                            {(newsTab === 'stock' ? news : realEstateNews).length > 0 ? (newsTab === 'stock' ? news : realEstateNews).map((item, idx) => (
                                <a
                                    key={item.link || idx}
                                    href={item.link || '#'}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="group flex items-start justify-between gap-3 p-2.5 rounded-xl bg-[var(--theme-bg)]/50 hover:bg-[var(--theme-bg)] border border-transparent hover:border-emerald-500/40 transition-all"
                                >
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <div className="text-xs font-bold text-[var(--theme-text)] group-hover:text-emerald-400 transition-colors line-clamp-2 leading-snug">
                                            {item.title}
                                        </div>
                                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-semibold">
                                            <span>{item.press || '뉴스'}</span>
                                            {item.publishedAt && (
                                                <>
                                                    <span>·</span>
                                                    <span className="tabular-nums">{item.publishedAt}</span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    {item.thumbUrl && (
                                        <img
                                            src={item.thumbUrl}
                                            alt=""
                                            loading="lazy"
                                            className="w-16 h-12 rounded-lg object-cover shrink-0 border border-[var(--theme-border)]/50 bg-slate-900"
                                        />
                                    )}
                                </a>
                            )) : (
                                <div className="py-6 text-center text-xs text-slate-400">주요뉴스를 불러오는 중...</div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default MarketHomeDesktop;
