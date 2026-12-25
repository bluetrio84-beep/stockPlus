import React, { useState } from 'react';
import classNames from 'classnames';
import {
    ArrowUpRight, ArrowDownRight, Bot, Building2, Calendar, CandlestickChart,
    ChevronRight, FileText, Globe2, LineChart, Newspaper, RefreshCw, Sparkles, TrendingUp
} from 'lucide-react';
import { ALL_HOME_SYMBOLS, MARKET_HOME_SYMBOLS } from './useMarketHome';
import MarketHomeChart from './MarketHomeChart';
import { extractInsightHeadline, formatMacroValue, formatRateValue, getPriceTrend } from './marketHomeUtils';

const renderInsightLinesMobile = (text) => {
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

const MarketHomeMobile = ({ logic }) => {
    const {
        navigate, prices, selectedSymbol, setSelectedSymbol,
        chartData, chartType, setChartType, isChartLoading,
        insight, news, realEstateNews, newsTab, setNewsTab, realEstateSummary, realEstateTop,
        topSectors, latestMagazine, calendarEvents,
        isRefreshing, handleManualRefresh
    } = logic;

    const [category, setCategory] = useState('all'); // 'all' | 'korea' | 'us' | 'macro'
    const visibleSymbols = category === 'all' ? ALL_HOME_SYMBOLS : MARKET_HOME_SYMBOLS[category];
    const selectedPrice = prices[selectedSymbol.code];
    const selectedTrend = getPriceTrend(selectedPrice);

    return (
        <div className="px-3.5 py-4 pb-20 space-y-4">
            {/* Mobile Hero Strip */}
            <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-indigo-600/20 via-cyan-500/10 to-transparent border border-[var(--theme-border)] rounded-2xl p-3.5">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center shrink-0">
                        <Globe2 size={18} className="text-white" />
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                            <span className="text-sm font-black text-[var(--theme-text)] truncate">종합 시황 홈</span>
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                15s LIVE
                            </span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-medium truncate">글로벌 지수 · 환율 · 금 · 부동산</div>
                    </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    <button
                        onClick={handleManualRefresh}
                        className="p-2 rounded-xl bg-[var(--theme-header)] border border-[var(--theme-border)] active:scale-95"
                    >
                        <RefreshCw size={15} className={classNames('text-slate-400', { 'animate-spin': isRefreshing })} />
                    </button>
                    <button
                        onClick={() => navigate('/trading')}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-[11px] font-black bg-gradient-to-r from-indigo-600 to-cyan-600 text-white shadow-md active:scale-95"
                    >
                        <TrendingUp size={13} />
                        트레이딩
                    </button>
                </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                    { id: 'all', label: '전체' },
                    { id: 'korea', label: '국내증시' },
                    { id: 'us', label: '미국증시' },
                    { id: 'macro', label: '환율·금·원자재' },
                ].map((tab) => (
                    <button
                        key={tab.id}
                        onClick={() => setCategory(tab.id)}
                        className={classNames(
                            'px-3 py-1.5 rounded-full text-xs font-black whitespace-nowrap border transition-all',
                            category === tab.id
                                ? 'bg-indigo-600 text-white border-indigo-500 shadow'
                                : 'bg-[var(--theme-header)] text-slate-400 border-[var(--theme-border)]'
                        )}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            {/* 2-Col Compact Ticker Cards */}
            <div className="grid grid-cols-2 gap-2.5">
                {visibleSymbols.map((item) => {
                    const priceObj = prices[item.code];
                    const { isUp, isDown } = getPriceTrend(priceObj);
                    const isSelected = selectedSymbol.code === item.code;
                    return (
                        <button
                            key={item.code}
                            onClick={() => setSelectedSymbol(item)}
                            className={classNames(
                                'text-left rounded-xl p-3 border transition-all active:scale-[0.98]',
                                'bg-[var(--theme-header)]',
                                isSelected
                                    ? 'border-indigo-500 ring-1 ring-indigo-500/40 shadow-md'
                                    : 'border-[var(--theme-border)]'
                            )}
                        >
                            <div className="flex items-center justify-between gap-1 mb-1">
                                <span className="text-[11px] font-black text-[var(--theme-text)] truncate">{item.label}</span>
                                <span className={classNames(
                                    'inline-flex items-center text-[10px] font-black tabular-nums shrink-0',
                                    isUp ? 'text-rose-400' : isDown ? 'text-blue-400' : 'text-slate-400'
                                )}>
                                    {isUp && <ArrowUpRight size={11} />}
                                    {isDown && <ArrowDownRight size={11} />}
                                    {priceObj ? formatRateValue(priceObj.changeRate) : '--'}
                                </span>
                            </div>
                            <div className="text-sm font-black tabular-nums text-[var(--theme-text)]">
                                {priceObj ? formatMacroValue(priceObj.currentPrice, item.unit) : '로딩중'}
                            </div>
                        </button>
                    );
                })}
            </div>

            {/* Interactive Chart Card */}
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-lg">
                <div className="flex items-center justify-between gap-2 mb-3">
                    <div>
                        <div className="text-[10px] font-black text-indigo-400 uppercase">{selectedSymbol.subLabel}</div>
                        <div className="flex items-baseline gap-2">
                            <span className="text-base font-black text-[var(--theme-text)]">{selectedSymbol.label}</span>
                            <span className="text-sm font-black tabular-nums text-[var(--theme-text)]">
                                {selectedPrice ? formatMacroValue(selectedPrice.currentPrice, selectedSymbol.unit) : '--'}
                            </span>
                        </div>
                    </div>
                    <div className="flex bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                        <button
                            onClick={() => setChartType('area')}
                            className={classNames('p-1.5 rounded-md', chartType === 'area' ? 'bg-indigo-600 text-white' : 'text-slate-400')}
                        >
                            <LineChart size={14} />
                        </button>
                        <button
                            onClick={() => setChartType('candle')}
                            className={classNames('p-1.5 rounded-md', chartType === 'candle' ? 'bg-indigo-600 text-white' : 'text-slate-400')}
                        >
                            <CandlestickChart size={14} />
                        </button>
                    </div>
                </div>

                {isChartLoading ? (
                    <div className="h-[220px] flex items-center justify-center text-xs font-bold text-slate-400">차트 로딩중...</div>
                ) : chartData.length === 0 ? (
                    <div className="h-[220px] flex items-center justify-center text-xs font-bold text-slate-400">차트 데이터 없음</div>
                ) : (
                    <MarketHomeChart
                        data={chartData}
                        chartType={chartType}
                        height={220}
                        isPositive={!selectedTrend.isDown}
                    />
                )}
            </div>

            {/* AI Insight Card */}
            <div
                onClick={() => navigate('/insight')}
                className="relative bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm overflow-hidden cursor-pointer active:scale-[0.99] transition-all"
            >
                <div className="flex items-center justify-between mb-2.5">
                    <h3 className="text-xs font-bold text-[var(--theme-text)] flex items-center gap-1.5">
                        <Sparkles size={14} className="text-amber-400" /> AI Market Insight
                    </h3>
                    <span className="text-[11px] font-semibold text-[var(--theme-point)] bg-[var(--theme-point)]/10 px-2 py-0.5 rounded-md">
                        상세 리포트 →
                    </span>
                </div>
                {renderInsightLinesMobile(insight?.insightText) || (
                    <p className="text-xs text-slate-500 italic">요약을 불러오는 중입니다...</p>
                )}
            </div>

            {/* Quick Action Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
                <button
                    onClick={() => navigate('/real-estate')}
                    className="flex items-center justify-between p-3.5 rounded-2xl bg-[var(--theme-header)] border border-[var(--theme-border)] active:scale-[0.98]"
                >
                    <div className="flex items-center gap-2">
                        <Building2 size={16} className="text-emerald-400" />
                        <div className="text-left">
                            <div className="text-xs font-black text-[var(--theme-text)]">부동산 동향</div>
                            <div className="text-[10px] text-slate-400">
                                서울 {realEstateSummary?.seoul_rate !== undefined ? `${Number(realEstateSummary.seoul_rate) > 0 ? '+' : ''}${Number(realEstateSummary.seoul_rate).toFixed(2)}%` : '-'}
                            </div>
                        </div>
                    </div>
                    <ChevronRight size={14} className="text-slate-500" />
                </button>
                <button
                    onClick={() => navigate('/paper-trading')}
                    className="flex items-center justify-between p-3.5 rounded-2xl bg-[var(--theme-header)] border border-[var(--theme-border)] active:scale-[0.98]"
                >
                    <div className="flex items-center gap-2">
                        <Bot size={16} className="text-cyan-400" />
                        <div className="text-left">
                            <div className="text-xs font-black text-[var(--theme-text)]">AI 모의투자</div>
                            <div className="text-[10px] text-slate-400">자율 펀드 현황</div>
                        </div>
                    </div>
                    <ChevronRight size={14} className="text-slate-500" />
                </button>
            </div>

            {/* Daily Report Magazine Summary Card */}
            <div
                onClick={() => navigate('/admin/magazine')}
                className="bg-[var(--theme-header)] border border-[var(--theme-border)] active:scale-[0.99] rounded-2xl p-4 space-y-2.5 cursor-pointer transition-all"
            >
                <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-black text-[var(--theme-text)] flex items-center gap-1.5 min-w-0">
                        <FileText size={14} className="text-amber-400 shrink-0" />
                        <span className="truncate">DAILY REPORT MAGAZINE</span>
                    </div>
                    <span className="text-[10.5px] font-bold text-amber-400 shrink-0 flex items-center gap-0.5">
                        보기 <ChevronRight size={13} />
                    </span>
                </div>
                {latestMagazine ? (
                    <>
                        <div className="flex items-start gap-3">
                            <div className="flex-1 min-w-0 space-y-1.5">
                                {latestMagazine.reportDate && (
                                    <span className="inline-block px-1.5 py-0.5 rounded-full text-[9.5px] font-black bg-amber-500/15 text-amber-400 border border-amber-500/30 tabular-nums">
                                        {latestMagazine.reportDate} · {latestMagazine.reportCount || 0}건
                                    </span>
                                )}
                                <div className="text-xs font-black text-[var(--theme-text)] leading-snug line-clamp-2">
                                    {latestMagazine.summary?.title || latestMagazine.title}
                                </div>
                                {latestMagazine.summary?.oneLineSummary && (
                                    <div className="text-[11px] text-[var(--theme-text)]/80 line-clamp-2 leading-relaxed">
                                        “{latestMagazine.summary.oneLineSummary}”
                                    </div>
                                )}
                            </div>
                            {latestMagazine.summary?.cardImages?.[0] && (
                                <img
                                    src={latestMagazine.summary.cardImages[0]}
                                    alt="데일리 인포그래픽"
                                    loading="lazy"
                                    className="w-16 h-20 rounded-lg object-cover shrink-0 border border-[var(--theme-border)] bg-slate-950"
                                />
                            )}
                        </div>
                        {(latestMagazine.summary?.topPicks?.rows || []).length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1.5 border-t border-[var(--theme-border)]/50">
                                {latestMagazine.summary.topPicks.rows.slice(0, 5).map((r, idx) => (
                                    <span
                                        key={idx}
                                        className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/25 truncate max-w-[120px]"
                                    >
                                        {r.stock}
                                    </span>
                                ))}
                            </div>
                        )}
                    </>
                ) : (
                    <div className="py-4 text-center text-[11px] text-slate-400 bg-[var(--theme-bg)]/40 rounded-xl border border-dashed border-[var(--theme-border)]">
                        최신 매거진이 없거나 관리자 로그인이 필요합니다.
                    </div>
                )}
            </div>

            {/* Upcoming Market Calendar Card */}
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-black text-[var(--theme-text)] flex items-center gap-1.5 min-w-0">
                        <Calendar size={14} className="text-emerald-400 shrink-0" />
                        <span className="truncate">주요 증시 캘린더</span>
                    </div>
                    <button
                        onClick={() => navigate('/market-cap')}
                        className="text-[10.5px] font-bold text-emerald-400 shrink-0 flex items-center gap-0.5"
                    >
                        전체 <ChevronRight size={13} />
                    </button>
                </div>
                <div className="space-y-1.5">
                    {calendarEvents.length > 0 ? calendarEvents.slice(0, 4).map((ev, idx) => (
                        <div
                            key={idx}
                            className="p-2.5 rounded-xl bg-[var(--theme-bg)]/50 border border-[var(--theme-border)]/50 flex items-start justify-between gap-2"
                        >
                            <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={classNames(
                                        'px-1.5 py-0.5 rounded text-[9px] font-black border',
                                        ev.impact === 'HIGH'
                                            ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                            : 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
                                    )}>
                                        {ev.category}
                                    </span>
                                    <span className="text-[10px] font-bold text-amber-400 tabular-nums">{ev.date}</span>
                                    {ev.dDay && (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[9px] font-black tabular-nums">
                                            {ev.dDay}
                                        </span>
                                    )}
                                </div>
                                <div className="text-[11.5px] font-bold text-[var(--theme-text)] line-clamp-1">{ev.title}</div>
                            </div>
                            {ev.impact === 'HIGH' && (
                                <span className="text-[9px] font-black text-rose-400 shrink-0 mt-0.5">핵심</span>
                            )}
                        </div>
                    )) : (
                        <div className="py-4 text-center text-[11px] text-slate-400">증시 일정을 불러오는 중...</div>
                    )}
                </div>
            </div>

            {/* Today's Leading Sectors TOP 5 */}
            {topSectors.length > 0 && (
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-black text-[var(--theme-text)] flex items-center gap-1.5 min-w-0">
                            <TrendingUp size={14} className="text-rose-400 shrink-0" />
                            <span className="truncate">오늘의 강세 업종 TOP 5</span>
                        </div>
                        <button
                            onClick={() => navigate('/admin/chart')}
                            className="text-[10.5px] font-bold text-rose-400 shrink-0 flex items-center gap-0.5"
                        >
                            맵 <ChevronRight size={13} />
                        </button>
                    </div>
                    <div className="space-y-1.5">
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
                                    className="w-full p-2.5 rounded-xl bg-[var(--theme-bg)]/50 border border-[var(--theme-border)]/50 flex items-center justify-between gap-2 text-left"
                                >
                                    <div className="min-w-0">
                                        <div className="text-xs font-black text-[var(--theme-text)] truncate">
                                            <span className="text-[10px] text-slate-400 mr-1.5">#{idx + 1}</span>
                                            {sec.industry_name}
                                        </div>
                                        {leadList.length > 0 && (
                                            <div className="text-[10px] text-slate-400 truncate mt-0.5">
                                                {leadList.join(' · ')}
                                            </div>
                                        )}
                                    </div>
                                    <span className={classNames(
                                        'text-xs font-black tabular-nums shrink-0',
                                        rate > 0 ? 'text-rose-400' : rate < 0 ? 'text-blue-400' : 'text-slate-400'
                                    )}>
                                        {rate > 0 ? `+${rate.toFixed(2)}%` : `${rate.toFixed(2)}%`}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Real Estate Top 3 */}
            {realEstateTop.length > 0 && (
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
                    <div className="text-xs font-black text-[var(--theme-text)] mb-2.5 flex items-center gap-1.5">
                        <Building2 size={14} className="text-emerald-400" />
                        주간 부동산 상승 Top 3
                    </div>
                    <div className="space-y-1.5">
                        {realEstateTop.slice(0, 3).map((area, idx) => {
                            const rate = Number(area.fluctuation_rate ?? area.changeRate ?? 0);
                            return (
                                <div key={idx} className="flex items-center justify-between text-xs py-1 border-b border-[var(--theme-border)]/40 last:border-0">
                                    <span className="font-bold text-[var(--theme-text)]/90">{area.region_name || area.regionName || area.areaName}</span>
                                    <span className="font-black text-rose-400 tabular-nums">+{rate.toFixed(2)}%</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Naver Finance & Real Estate Main News (Tab Switch) */}
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="text-xs font-black text-[var(--theme-text)] flex items-center gap-1.5 min-w-0">
                        <Newspaper size={14} className="text-emerald-400 shrink-0" />
                        <span className="truncate">증시·부동산 주요뉴스</span>
                    </div>
                    <div className="inline-flex rounded-lg bg-[var(--theme-bg)] p-0.5 border border-[var(--theme-border)] shrink-0">
                        <button
                            type="button"
                            onClick={() => setNewsTab('stock')}
                            className={classNames(
                                'px-2 py-0.5 rounded-md text-[10px] font-black transition-all',
                                newsTab === 'stock' ? 'bg-emerald-500 text-white' : 'text-slate-400'
                            )}
                        >
                            증시 {news.length}
                        </button>
                        <button
                            type="button"
                            onClick={() => setNewsTab('realestate')}
                            className={classNames(
                                'px-2 py-0.5 rounded-md text-[10px] font-black transition-all',
                                newsTab === 'realestate' ? 'bg-indigo-500 text-white' : 'text-slate-400'
                            )}
                        >
                            부동산 {realEstateNews.length}
                        </button>
                    </div>
                </div>
                <div className="space-y-2">
                    {(newsTab === 'stock' ? news : realEstateNews).slice(0, 8).map((item, idx) => (
                        <a
                            key={item.link || idx}
                            href={item.link || '#'}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-start justify-between gap-2.5 p-2.5 rounded-xl bg-[var(--theme-bg)]/50 border border-[var(--theme-border)]/40"
                        >
                            <div className="flex-1 min-w-0 space-y-1">
                                <div className="text-xs font-bold text-[var(--theme-text)] line-clamp-2">{item.title}</div>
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
                                    className="w-14 h-10 rounded-lg object-cover shrink-0 border border-[var(--theme-border)]/50 bg-slate-900"
                                />
                            )}
                        </a>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default MarketHomeMobile;
