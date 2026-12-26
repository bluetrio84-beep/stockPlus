import React, { useState, useEffect, useMemo } from 'react';
import { 
    Home, Building2, TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight, 
    RefreshCw, Layers, MapPin, Calendar, Flame, AlertCircle, ShieldCheck, 
    CheckCircle2, Sparkles, Filter, ChevronRight, Clock, Map
} from 'lucide-react';
import classNames from 'classnames';
import { 
    fetchRealEstateSummary, 
    fetchRealEstateRankings, 
    fetchRealEstateDates
} from '../api/stockApi';
import RealEstateMapGrid from './RealEstateMapGrid';
import RealEstateTrendTab from './RealEstateTrendTab';
import RealEstateJeonseTab from './RealEstateJeonseTab';
import RealEstateGapTab from './RealEstateGapTab';

const RealEstateDashboard = () => {
    // 탭: 'rankings' | 'map' | 'trend' (20주 추이·토허제) | 'jeonse' (매매·전세 수급)
    const [activeTab, setActiveTab] = useState('rankings');

    // 1. 기간 구분: 'WEEKLY' (주간) | 'MONTHLY' (월간) | 'YEARLY' (연간)
    const [periodType, setPeriodType] = useState('WEEKLY');

    // 2. 기관 선택 (KB부동산 vs 한국부동산원)
    const [sourceType, setSourceType] = useState('KB'); // 'KB' | 'REB'

    // 3. 선택된 기준일자 (월간/연간 선택용)
    const [availableDates, setAvailableDates] = useState([]);
    const [selectedDate, setSelectedDate] = useState('');

    // 4. 지역 선택 (전체 vs 수도권 vs 지방)
    const [regionType, setRegionType] = useState('ALL'); // 'ALL' | '수도권' | '지방'

    // 5. 상승/하락 순위 선택
    const [orderType, setOrderType] = useState('UP'); // 'UP' (상승률 Top 50) | 'DOWN' (하락률 Top 50)

    // 데이터 상태
    const [summary, setSummary] = useState(null);
    const [rankings, setRankings] = useState([]);
    const [mapRankings, setMapRankings] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchKeyword, setSearchKeyword] = useState('');
    const [showScheduleTip, setShowScheduleTip] = useState(false);
    const [latestDates, setLatestDates] = useState({ kb: '', reb: '' });

    useEffect(() => {
        Promise.allSettled([
            fetchRealEstateDates('KB', 'WEEKLY'),
            fetchRealEstateDates('REB', 'WEEKLY'),
        ]).then(([kbRes, rebRes]) => {
            setLatestDates({
                kb: kbRes.status === 'fulfilled' && kbRes.value?.[0] ? kbRes.value[0] : '',
                reb: rebRes.status === 'fulfilled' && rebRes.value?.[0] ? rebRes.value[0] : '',
            });
        });
    }, []);

    // 기간 구분 또는 기관 변경 시 기준일자 목록 로드
    useEffect(() => {
        const loadDates = async () => {
            if (activeTab !== 'rankings' && activeTab !== 'map') return;
            try {
                const dates = await fetchRealEstateDates(sourceType, periodType);
                setAvailableDates(dates);
                if (dates.length > 0) {
                    setSelectedDate(dates[0]);
                } else {
                    setSelectedDate('');
                }
            } catch (err) {
                console.error('Failed to load dates:', err);
            }
        };
        loadDates();
    }, [sourceType, periodType, activeTab]);

    // 데이터 로드
    const loadData = async () => {
        setIsLoading(true);
        try {
            if (activeTab === 'rankings') {
                const [summaryRes, rankingsRes] = await Promise.all([
                    fetchRealEstateSummary(sourceType, periodType, selectedDate),
                    fetchRealEstateRankings(sourceType, periodType, selectedDate, regionType, orderType, 50)
                ]);
                setSummary(summaryRes);
                setRankings(rankingsRes);
            } else if (activeTab === 'map') {
                const mapRes = await fetchRealEstateRankings(sourceType, periodType, selectedDate, '수도권', 'UP', 200);
                setMapRankings(mapRes);
            }
        } catch (e) {
            console.error('RealEstate load error:', e);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, [activeTab, sourceType, periodType, selectedDate, regionType, orderType]);

    // 검색 필터링 (안양시 만안구 등 실시간 검색)
    const filteredRankings = useMemo(() => {
        if (!searchKeyword.trim()) return rankings;
        const kw = searchKeyword.trim().toLowerCase();
        return rankings.filter(r => (r.region_name && r.region_name.toLowerCase().includes(kw)));
    }, [rankings, searchKeyword]);

    // 억/만원 포맷터
    const formatPrice = (val) => {
        if (!val) return '0원';
        const num = parseInt(val, 10);
        if (num >= 10000) {
            const eok = Math.floor(num / 10000);
            const man = num % 10000;
            return man > 0 ? `${eok}억 ${man.toLocaleString()}만` : `${eok}억`;
        }
        return `${num.toLocaleString()}만`;
    };

    const getPeriodName = () => {
        if (periodType === 'WEEKLY') return '주간';
        if (periodType === 'MONTHLY') return '월간';
        if (periodType === 'YEARLY') return '연간';
        return '주간';
    };

    return (
        <div className="flex flex-col h-full bg-[var(--theme-bg)] text-[var(--theme-text)] overflow-hidden transition-colors duration-500">
            {/* 상단 헤더 바 */}
            <div className="bg-[var(--theme-header)] border-b border-[var(--theme-border)] px-3 sm:px-6 py-2 sm:py-3.5 shrink-0 shadow-md">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 sm:gap-3">
                    <div className="flex items-center gap-2 sm:gap-3">
                        <div className="p-1.5 sm:p-2 bg-rose-500/10 text-rose-500 rounded-lg sm:rounded-xl border border-rose-500/20 shadow-xs">
                            <Building2 size={16} className="sm:w-5 sm:h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                                <h1 className="text-sm sm:text-lg font-black tracking-tight text-[var(--theme-text)]">
                                    부동산 시장 현황
                                </h1>
                                <span className="text-[9px] sm:text-[10px] font-black px-1.5 sm:px-2 py-0.2 sm:py-0.5 rounded-full bg-rose-500/10 text-rose-500 border border-rose-500/20">
                                    REAL ESTATE
                                </span>
                                {/* 수집 스케줄 안내 배지 + 툴팁 (PC 호버 / 모바일 터치 지원) */}
                                <div className="relative group">
                                    <button
                                        type="button"
                                        onClick={() => setShowScheduleTip((v) => !v)}
                                        onBlur={() => setTimeout(() => setShowScheduleTip(false), 180)}
                                        title="한국부동산원: 매주 목요일 15:00 / KB부동산: 매주 금요일 10:00"
                                        className="flex items-center gap-1 text-[9.5px] sm:text-[10.5px] font-bold px-1.5 sm:px-2 py-0.5 rounded-full bg-slate-800/70 text-slate-300 border border-[var(--theme-border)] hover:border-rose-500/50 hover:text-white transition-all"
                                    >
                                        <Clock size={10} className="text-rose-400 shrink-0" />
                                        <span className="sm:hidden">수집시간</span>
                                        <span className="hidden sm:inline">REB 목 15:00 · KB 금 10:00</span>
                                    </button>
                                    <div
                                        className={classNames(
                                            "absolute left-0 top-full mt-1.5 z-50 w-60 sm:w-64 p-2.5 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl text-[11px] text-slate-200 transition-all",
                                            showScheduleTip ? "block" : "hidden group-hover:block"
                                        )}
                                    >
                                        <div className="font-black text-rose-400 mb-1.5 flex items-center gap-1">
                                            <Clock size={11} /> 주간 데이터 자동 수집 안내
                                        </div>
                                        <div className="space-y-1 text-[10.5px]">
                                            <div className="flex items-center justify-between">
                                                <span className="text-slate-400">🏢 한국부동산원(REB)</span>
                                                <span className="font-black text-cyan-400">매주 목요일 15:00+</span>
                                            </div>
                                            <div className="flex items-center justify-between">
                                                <span className="text-slate-400">🏠 KB부동산(KB)</span>
                                                <span className="font-black text-amber-400">매주 금요일 10:00+</span>
                                            </div>
                                        </div>
                                        <p className="mt-1.5 pt-1.5 border-t border-slate-800 text-[9.5px] text-slate-400">
                                            공표 직후 자동으로 공식 API·보도자료를 파싱해 적재됩니다.
                                        </p>
                                    </div>
                                </div>
                            </div>
                            <p className="hidden sm:block text-[11px] font-bold text-slate-500 mt-0.5">
                                한국부동산원(REB) &amp; KB부동산 공표 주간·월간·연간 변동률, 20주 추이·토허제 및 매매·전세 수급 심리
                            </p>
                            {(latestDates.kb || latestDates.reb) && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 tabular-nums">
                                        REB 최신: {latestDates.reb || '-'}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-500/10 text-amber-400 border border-amber-500/30 tabular-nums">
                                        KB 최신: {latestDates.kb || '-'}
                                    </span>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 메인 탭 전환: 시세 변동률 랭킹 / 수도권 지도 / 20주 추이·토허제 / 매매·전세 심리 (모바일 2x2 깔끔 배치) */}
                    <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 bg-[var(--theme-bg)] p-1 rounded-xl border border-[var(--theme-border)] shrink-0 w-full md:w-auto">
                        <button
                            onClick={() => { setActiveTab('rankings'); setSearchKeyword(''); }}
                            className={classNames(
                                "flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-black whitespace-nowrap transition-all",
                                activeTab === 'rankings'
                                    ? "bg-rose-500 text-white shadow-md shadow-rose-500/20"
                                    : "text-slate-400 hover:text-[var(--theme-text)]"
                            )}
                        >
                            <TrendingUp size={12} className="shrink-0" />
                            <span>시세 변동률 Top 50</span>
                        </button>
                        <button
                            onClick={() => { setActiveTab('map'); setSearchKeyword(''); }}
                            className={classNames(
                                "flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-black whitespace-nowrap transition-all",
                                activeTab === 'map'
                                    ? "bg-rose-500 text-white shadow-md shadow-rose-500/20"
                                    : "text-slate-400 hover:text-[var(--theme-text)]"
                            )}
                        >
                            <Map size={12} className="shrink-0" />
                            <span>🗺️ 수도권 지도</span>
                        </button>
                        <button
                            onClick={() => { setActiveTab('trend'); setSearchKeyword(''); }}
                            className={classNames(
                                "flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-black whitespace-nowrap transition-all",
                                activeTab === 'trend'
                                    ? "bg-rose-500 text-white shadow-md shadow-rose-500/20"
                                    : "text-slate-400 hover:text-[var(--theme-text)]"
                            )}
                        >
                            <Sparkles size={12} className="shrink-0" />
                            <span>📈 추이·토허제</span>
                        </button>
                        <button
                            onClick={() => { setActiveTab('jeonse'); setSearchKeyword(''); }}
                            className={classNames(
                                "flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-black whitespace-nowrap transition-all",
                                activeTab === 'jeonse'
                                    ? "bg-rose-500 text-white shadow-md shadow-rose-500/20"
                                    : "text-slate-400 hover:text-[var(--theme-text)]"
                            )}
                        >
                            <Flame size={12} className="shrink-0" />
                            <span>🔥 매매·전세 심리</span>
                        </button>
                        <button
                            onClick={() => { setActiveTab('gap'); setSearchKeyword(''); }}
                            className={classNames(
                                "flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-black whitespace-nowrap transition-all",
                                activeTab === 'gap'
                                    ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
                                    : "text-slate-400 hover:text-[var(--theme-text)]"
                            )}
                        >
                            <span>⚖️ 기관 괴리율</span>
                        </button>
                    </div>
                </div>

                {/* 서브 필터 컨트롤 바 */}
                {(activeTab === 'rankings' || activeTab === 'map') ? (
                    <div className="mt-2 sm:mt-3.5 pt-2 sm:pt-3 border-t border-[var(--theme-border)]/50 flex flex-wrap items-center justify-between gap-1.5 sm:gap-3">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            {/* 1. 기간 구분: 주간 / 월간 / 연간 */}
                            <div className="flex items-center bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                                {[
                                    { id: 'WEEKLY', label: '주간' },
                                    { id: 'MONTHLY', label: '월간' },
                                    { id: 'YEARLY', label: '연간' }
                                ].map(p => (
                                    <button
                                        key={p.id}
                                        onClick={() => setPeriodType(p.id)}
                                        className={classNames(
                                            "px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-[11px] font-black transition-all",
                                            periodType === p.id 
                                                ? "bg-rose-500 text-white shadow-xs" 
                                                : "text-slate-400 hover:text-[var(--theme-text)]"
                                        )}
                                    >
                                        {p.label}
                                    </button>
                                ))}
                            </div>

                            {/* 기준일자 선택 드롭다운 */}
                            {availableDates.length > 0 && (
                                <div className="flex items-center gap-1 bg-[var(--theme-bg)] px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg border border-[var(--theme-border)] shadow-xs">
                                    <Calendar size={12} className="text-rose-500 shrink-0" />
                                    <span className="text-[9.5px] sm:text-[10px] font-black text-slate-400">기준</span>
                                    <select
                                        value={selectedDate}
                                        onChange={(e) => setSelectedDate(e.target.value)}
                                        aria-label="기준일자 선택"
                                        className="bg-transparent text-[11px] sm:text-xs font-black text-[var(--theme-text)] focus:outline-none cursor-pointer py-0 font-mono"
                                    >
                                        {availableDates.map(d => (
                                            <option key={d} value={d} className="bg-slate-900 text-white font-mono">
                                                {d}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {/* 기관 구분: KB부동산 vs 한국부동산원 (위로 올려서 밀착 및 크기 축소) */}
                            <div className="flex items-center bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                                <button
                                    onClick={() => setSourceType('KB')}
                                    className={classNames(
                                        "px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-[11px] font-black transition-all",
                                        sourceType === 'KB' ? "bg-amber-500 text-white shadow-xs" : "text-slate-400 hover:text-[var(--theme-text)]"
                                    )}
                                >
                                    <span className="sm:hidden">KB</span>
                                    <span className="hidden sm:inline">KB부동산</span>
                                </button>
                                <button
                                    onClick={() => setSourceType('REB')}
                                    className={classNames(
                                        "px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-[11px] font-black transition-all",
                                        sourceType === 'REB' ? "bg-blue-600 text-white shadow-xs" : "text-slate-400 hover:text-[var(--theme-text)]"
                                    )}
                                >
                                    <span className="sm:hidden">부동산원</span>
                                    <span className="hidden sm:inline">한국부동산원 (REB)</span>
                                </button>
                            </div>

                            {/* rankings 탭일 때만 지역/정렬 필터 추가 노출 */}
                            {activeTab === 'rankings' && (
                                <>
                                    {/* 지역 권역 필터: 전체 vs 수도권 vs 지방 */}
                                    <div className="flex items-center bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                                        {[
                                            { id: 'ALL', name: '전국 전체' },
                                            { id: '수도권', name: '수도권 (서울/경기/인천)' },
                                            { id: '지방', name: '지방 광역시/도' }
                                        ].map(r => (
                                            <button
                                                key={r.id}
                                                onClick={() => setRegionType(r.id)}
                                                className={classNames(
                                                    "px-2.5 py-1 rounded-md text-[11px] font-black transition-all",
                                                    regionType === r.id ? "bg-[var(--theme-header)] text-[var(--theme-point)] border border-[var(--theme-border)] shadow-xs" : "text-slate-400 hover:text-[var(--theme-text)]"
                                                )}
                                            >
                                                {r.name}
                                            </button>
                                        ))}
                                    </div>

                                    {/* 정렬: 상승률 Top 50 vs 하락률 Top 50 */}
                                    <div className="flex items-center bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                                        <button
                                            onClick={() => setOrderType('UP')}
                                            className={classNames(
                                                "flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-black transition-all",
                                                orderType === 'UP' ? "bg-red-500/20 text-red-500 border border-red-500/30" : "text-slate-400 hover:text-[var(--theme-text)]"
                                            )}
                                        >
                                            <TrendingUp size={12} /> {getPeriodName()} 상승률 Top 50
                                        </button>
                                        <button
                                            onClick={() => setOrderType('DOWN')}
                                            className={classNames(
                                                "flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-black transition-all",
                                                orderType === 'DOWN' ? "bg-blue-500/20 text-blue-500 border border-blue-500/30" : "text-slate-400 hover:text-[var(--theme-text)]"
                                            )}
                                        >
                                            <TrendingDown size={12} /> {getPeriodName()} 하락률 Top 50
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* rankings 탭 검색창 */}
                        {activeTab === 'rankings' && (
                            <div className="w-full sm:w-60">
                                <input
                                    type="text"
                                    value={searchKeyword}
                                    onChange={(e) => setSearchKeyword(e.target.value)}
                                    placeholder="만안구, 동안구, 영통구 등 검색..."
                                    className="w-full bg-[var(--theme-bg)] text-[var(--theme-text)] text-xs font-bold px-3 py-1.5 rounded-xl border border-[var(--theme-border)] focus:outline-none focus:border-rose-500 transition-colors"
                                />
                            </div>
                        )}
                    </div>
                ) : activeTab === 'trend' ? (
                    <div className="mt-2 pt-2 border-t border-[var(--theme-border)]/50 flex items-center justify-between gap-2">
                        <span className="text-[10.5px] sm:text-xs text-slate-400 font-bold">
                            모멘텀·규제 모니터 기준 기관:
                        </span>
                        <div className="flex items-center bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                            {[{ id: 'KB', label: 'KB부동산' }, { id: 'REB', label: '한국부동산원' }].map((src) => (
                                <button
                                    key={src.id}
                                    onClick={() => setSourceType(src.id)}
                                    className={classNames(
                                        "px-2.5 py-1 rounded-md text-[10.5px] font-black transition-all",
                                        sourceType === src.id ? "bg-rose-500 text-white" : "text-slate-400 hover:text-[var(--theme-text)]"
                                    )}
                                >
                                    {src.label}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : null}
            </div>

            {/* 메인 콘텐츠 영역 */}
            {activeTab === 'map' ? (
                <div className="flex-1 overflow-hidden flex flex-col">
                    {isLoading ? (
                        <div className="h-64 flex flex-col items-center justify-center gap-3 text-slate-500">
                            <RefreshCw size={28} className="animate-spin text-rose-500" />
                            <span className="text-xs font-black">수도권 부동산 지도 데이터를 불러오는 중...</span>
                        </div>
                    ) : (
                        <RealEstateMapGrid
                            data={mapRankings}
                            sourceType={sourceType}
                            periodType={periodType}
                            baseDate={selectedDate}
                        />
                    )}
                </div>
            ) : (
                <div className="flex-1 overflow-y-auto custom-scrollbar p-3 sm:p-6 space-y-4">
                {/* 1. 매크로 요약 지표 카드 */}
                {activeTab === 'rankings' && summary && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                        {[
                            { label: '전국 매매', val: summary.nation_rate, tag: '전국 종합' },
                            { label: '수도권', val: summary.capital_rate, tag: '서울/경기/인천' },
                            { label: '서울', val: summary.seoul_rate, tag: '25개 자치구' },
                            { label: '경기', val: summary.gyeonggi_rate, tag: '28개 시/3개 군' },
                            { label: '인천', val: summary.incheon_rate, tag: '8개 구/2개 군' },
                            { label: '지방', val: summary.local_rate, tag: '5대광역시/도' }
                        ].map((item, idx) => {
                            const isUp = item.val > 0;
                            const isDown = item.val < 0;
                            return (
                                <div key={idx} className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-3 shadow-sm hover:border-slate-500/30 transition-all">
                                    <div className="flex items-center justify-between text-slate-400 mb-1">
                                        <span className="text-[10px] font-black uppercase tracking-wider">{item.label}</span>
                                        <span className="text-[9px] font-mono text-slate-500">{summary.base_date}</span>
                                    </div>
                                    <div className="flex items-baseline justify-between">
                                        <span className={classNames(
                                            "text-lg sm:text-xl font-black font-mono tracking-tight",
                                            isUp ? "text-red-500" : isDown ? "text-blue-500" : "text-slate-400"
                                        )}>
                                            {isUp ? '+' : ''}{item.val}%
                                        </span>
                                        <span className={classNames(
                                            "text-[10px] font-black px-1.5 py-0.5 rounded",
                                            isUp ? "bg-red-500/10 text-red-500" : isDown ? "bg-blue-500/10 text-blue-500" : "bg-slate-500/10 text-slate-400"
                                        )}>
                                            {isUp ? '상승' : isDown ? '하락' : '보합'}
                                        </span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* 2. 시세 변동률 Top 50 테이블 */}
                {activeTab === 'rankings' ? (
                    isLoading ? (
                        <div className="h-64 flex flex-col items-center justify-center gap-3 text-slate-500">
                            <RefreshCw size={28} className="animate-spin text-rose-500" />
                            <span className="text-xs font-black">부동산 시세 동향 데이터를 불러오는 중...</span>
                        </div>
                    ) : filteredRankings.length === 0 ? (
                        <div className="h-64 flex flex-col items-center justify-center text-slate-500">
                            <span className="text-sm font-black">해당 조건의 부동산 지역 데이터가 없습니다.</span>
                        </div>
                    ) : (
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl sm:rounded-2xl shadow-xl overflow-hidden">
                            <div className="px-2.5 sm:px-4 py-2 sm:py-3 border-b border-[var(--theme-border)] flex items-center justify-between gap-1.5 bg-[var(--theme-bg)]/40">
                                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                    <span className="text-[10px] sm:text-xs font-black text-[var(--theme-text)] truncate">
                                        {sourceType === 'KB' ? 'KB부동산' : '한국부동산원(REB)'} [{getPeriodName()}] {regionType === 'ALL' ? '전국' : regionType} {orderType === 'UP' ? '상승률 Top 50' : '하락률 Top 50'}
                                    </span>
                                    <span className="hidden xs:inline text-[9px] sm:text-[10px] font-mono font-bold text-slate-500 shrink-0">
                                        (총 {filteredRankings.length}개)
                                    </span>
                                </div>
                                <span className="text-[9px] sm:text-[10px] font-black px-1.5 sm:px-2 py-0.5 rounded bg-rose-500/10 text-rose-500 border border-rose-500/20 shrink-0">
                                    기준: {summary?.base_date || selectedDate || '최신'}
                                </span>
                            </div>

                            <div className="overflow-x-auto sm:overflow-visible">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-[var(--theme-border)] bg-[var(--theme-bg)]/60 text-[9px] sm:text-[11px] font-black text-slate-400 uppercase tracking-wider">
                                            <th className="py-2 sm:py-3 px-1 sm:px-4 text-center w-7 sm:w-16">순위</th>
                                            <th className="py-2 sm:py-3 px-1.5 sm:px-4">지역명 (시·군·구)</th>
                                            <th className="py-2 sm:py-3 px-1 sm:px-4 text-center w-14 sm:w-auto">권역</th>
                                            <th className="py-2 sm:py-3 px-1.5 sm:px-4 text-right">매매가격 증감률</th>
                                            <th className="py-2 sm:py-3 px-1 sm:px-4 text-center w-12 sm:w-auto">기간</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--theme-border)]/50 text-[10px] sm:text-xs font-bold">
                                        {filteredRankings.map((r, idx) => {
                                            const rank = idx + 1;
                                            const rate = parseFloat(r.fluctuation_rate || '0');
                                            const isUp = rate > 0;
                                            const isDown = rate < 0;

                                            return (
                                                <tr key={idx} className="hover:bg-[var(--theme-bg)]/70 transition-colors">
                                                    <td className="py-1.5 sm:py-3 px-1 sm:px-4 text-center">
                                                        <span className={classNames(
                                                            "inline-flex items-center justify-center w-5 h-5 sm:w-6 sm:h-6 rounded-md sm:rounded-lg font-black text-[9px] sm:text-xs font-mono",
                                                            rank === 1 ? "bg-amber-500/20 text-amber-500 border border-amber-500/40" :
                                                            rank === 2 ? "bg-slate-400/20 text-slate-300 border border-slate-400/40" :
                                                            rank === 3 ? "bg-amber-700/20 text-amber-600 border border-amber-700/40" :
                                                            "text-slate-400"
                                                        )}>
                                                            {rank}
                                                        </span>
                                                    </td>
                                                    <td className="py-1.5 sm:py-3 px-1.5 sm:px-4">
                                                        <span className="font-black text-[11px] sm:text-sm text-[var(--theme-text)] truncate max-w-[120px] xs:max-w-none block">
                                                            {r.region_name}
                                                        </span>
                                                    </td>
                                                    <td className="py-1.5 sm:py-3 px-1 sm:px-4 text-center">
                                                        <span className={classNames(
                                                            "text-[8.5px] sm:text-[10px] font-black px-1 sm:px-2 py-0.2 sm:py-0.5 rounded border",
                                                            r.region_type === '수도권' 
                                                                ? "bg-indigo-500/10 text-indigo-400 border-indigo-500/30" 
                                                                : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                                        )}>
                                                            {r.region_type}
                                                        </span>
                                                    </td>
                                                    <td className="py-1.5 sm:py-3 px-1.5 sm:px-4 text-right whitespace-nowrap">
                                                        <span className={classNames(
                                                            "inline-block px-1.5 sm:px-2.5 py-0.2 sm:py-0.5 rounded-md sm:rounded-lg text-[9.5px] sm:text-xs font-black font-mono",
                                                            isUp ? "bg-red-500/10 text-red-500 border border-red-500/20" :
                                                            isDown ? "bg-blue-500/10 text-blue-500 border border-blue-500/20" :
                                                            "bg-slate-500/10 text-slate-400"
                                                        )}>
                                                            {isUp ? '+' : ''}{rate.toFixed(2)}%
                                                        </span>
                                                    </td>
                                                    <td className="py-1.5 sm:py-3 px-1 sm:px-4 text-center whitespace-nowrap">
                                                        <span className="text-[9px] sm:text-[10px] font-mono text-slate-400">
                                                            {getPeriodName()}
                                                        </span>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )
                ) : activeTab === 'trend' ? (
                    <RealEstateTrendTab sourceType={sourceType} />
                ) : activeTab === 'gap' ? (
                    <RealEstateGapTab />
                ) : (
                    <RealEstateJeonseTab />
                )}
            </div>
            )}
        </div>
    );
};

export default RealEstateDashboard;
