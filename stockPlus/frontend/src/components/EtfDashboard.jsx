import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, ArrowUpRight, BarChart2, ChevronLeft, ChevronRight, Flame, Info, Landmark, Layers, Loader2, RefreshCw, Search, TrendingUp, Trophy, X } from 'lucide-react';
import classNames from 'classnames';
import { fetchEtfDetail, fetchEtfList, fetchEtfRanking } from '../api/stockApi';

const RANKING_PRESETS = [
  { id: 'aum', label: '운용 자산', desc: '순자산 규모 TOP 100', icon: Landmark, accent: 'from-sky-500/20 to-blue-500/10 border-sky-500/40 text-sky-300' },
  { id: 'priceTop', label: '거래대금 상위', desc: '자금 쏠림 TOP 100', icon: Trophy, accent: 'from-amber-500/20 to-orange-500/10 border-amber-500/40 text-amber-300' },
  { id: 'popular', label: '인기 종목', desc: '실시간 조회수 TOP 100', icon: Flame, accent: 'from-rose-500/20 to-pink-500/10 border-rose-500/40 text-rose-300' },
  { id: 'return1m', label: '1개월 수익률', desc: '단기 강세 TOP 100', icon: TrendingUp, accent: 'from-emerald-500/20 to-teal-500/10 border-emerald-500/40 text-emerald-300' },
  { id: 'return3m', label: '3개월 수익률', desc: '분기 추세 TOP 100', icon: TrendingUp, accent: 'from-indigo-500/20 to-blue-500/10 border-indigo-500/40 text-indigo-300' },
  { id: 'return6m', label: '6개월 수익률', desc: '중기 주도 TOP 100', icon: TrendingUp, accent: 'from-violet-500/20 to-purple-500/10 border-violet-500/40 text-violet-300' },
  { id: 'trading', label: '거래량 상위', desc: '매매 회전 TOP 100', icon: Activity, accent: 'from-cyan-500/20 to-sky-500/10 border-cyan-500/40 text-cyan-300' },
];

const CATEGORIES = [
  '전체',
  '국내지수',
  '업종·테마',
  '레버리지·인버스',
  '해외주식',
  '배당·커버드콜',
  '원자재',
  '채권·금리',
  '기타·혼합',
];

const SORTS = [
  { id: 'amount', label: '거래대금순' },
  { id: 'marketCap', label: '운용자산순' },
  { id: 'changeRate', label: '등락률순' },
  { id: 'return3m', label: '3개월 수익률순' },
  { id: 'disparity', label: '괴리율 절대값순' },
];

const fmtWon = (v) => `${Math.round(Number(v) || 0).toLocaleString()}원`;
const fmtAmt = (millionWon) => {
  const m = Number(millionWon) || 0;
  if (m >= 10000) return `${(m / 10000).toFixed(1)}조`;
  if (m >= 100) return `${Math.round(m / 100).toLocaleString()}억`;
  return `${Math.round(m).toLocaleString()}백만`;
};
const fmtCap = (eok) => {
  const n = Number(eok) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1)}조`;
  return `${n.toLocaleString()}억`;
};
const fmtSignedPct = (v) => {
  if (v === null || v === undefined || v === '') return '-';
  const n = Number(v);
  if (Number.isNaN(n)) return '-';
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
};
const fmtVol = (v) => {
  const n = Number(v) || 0;
  if (n >= 100000000) return `${(n / 100000000).toFixed(1)}억`;
  if (n >= 10000) return `${Math.round(n / 10000).toLocaleString()}만`;
  return n.toLocaleString();
};
const rateColor = (v) => {
  if (v === null || v === undefined || v === '') return 'text-slate-500';
  const n = Number(v);
  if (Number.isNaN(n)) return 'text-slate-500';
  if (n > 0) return 'text-rose-400';
  if (n < 0) return 'text-sky-400';
  return 'text-slate-400';
};
const rankBadgeClass = (rank) => {
  if (rank === 1) return 'bg-amber-400/20 text-amber-300 border border-amber-400/40';
  if (rank === 2) return 'bg-slate-300/20 text-slate-200 border border-slate-300/40';
  if (rank === 3) return 'bg-orange-400/20 text-orange-300 border border-orange-400/40';
  return 'text-slate-400';
};

export default function EtfDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activePreset, setActivePreset] = useState('priceTop'); // 'all' | priceTop | popular | trading | return1m | return3m | return6m
  const [rankingData, setRankingData] = useState(null);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [category, setCategory] = useState('전체');
  const [sortBy, setSortBy] = useState('amount');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 30;

  const [selectedEtf, setSelectedEtf] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchEtfList();
      if (res && Array.isArray(res.items)) {
        setData(res);
      }
    } catch (e) {
      console.error('Failed to load ETF list:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRanking = useCallback(async (type) => {
    if (!type || type === 'all') {
      setRankingData(null);
      return;
    }
    setRankingLoading(true);
    try {
      const res = await fetchEtfRanking(type);
      if (res && Array.isArray(res.items)) {
        setRankingData(res);
      }
    } catch (e) {
      console.error('Failed to load ETF ranking:', e);
    } finally {
      setRankingLoading(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (activePreset !== 'all') {
      loadRanking(activePreset);
    }
  }, [activePreset, loadRanking]);

  const handleSelectPreset = (presetId) => {
    setPage(1);
    if (activePreset === presetId && presetId !== 'all') {
      setActivePreset('all');
      return;
    }
    setActivePreset(presetId);
    if (presetId !== 'all') {
      setCategory('전체');
    }
  };

  const handleRefresh = () => {
    loadList();
    if (activePreset !== 'all') loadRanking(activePreset);
  };

  const openDetail = async (item) => {
    setSelectedEtf(item);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await fetchEtfDetail(item.code);
      setDetail(res);
    } catch (e) {
      console.error('Failed to load ETF detail:', e);
    } finally {
      setDetailLoading(false);
    }
  };

  const isRankingMode = activePreset !== 'all';
  const currentPresetMeta = RANKING_PRESETS.find((p) => p.id === activePreset);

  const filtered = useMemo(() => {
    const sourceItems = isRankingMode
      ? (rankingData?.type === activePreset && Array.isArray(rankingData?.items) ? rankingData.items : [])
      : (Array.isArray(data?.items) ? data.items : []);
    const q = query.trim().toLowerCase();
    const list = sourceItems.filter((it) => {
      if (!isRankingMode) {
        if (category === '배당·커버드콜') {
          if (!it.isDividend) return false;
        } else if (category !== '전체' && it.category !== category) {
          return false;
        }
      }
      if (!q) return true;
      return (
        String(it.name || '').toLowerCase().includes(q) ||
        String(it.code || '').toLowerCase().includes(q) ||
        String(it.summary || '').toLowerCase().includes(q) ||
        String(it.etfType || '').toLowerCase().includes(q)
      );
    });
    if (isRankingMode) {
      return list;
    }
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'changeRate') return Number(b.changeRate || 0) - Number(a.changeRate || 0);
      if (sortBy === 'return3m') return Number(b.return3m || 0) - Number(a.return3m || 0);
      if (sortBy === 'marketCap') return Number(b.marketCap || 0) - Number(a.marketCap || 0);
      if (sortBy === 'disparity') return Math.abs(Number(b.disparityRate || 0)) - Math.abs(Number(a.disparityRate || 0));
      return Number(b.amount || 0) - Number(a.amount || 0);
    });
    return sorted.map((it, idx) => ({ ...it, rank: idx + 1 }));
  }, [data, rankingData, activePreset, isRankingMode, category, sortBy, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const sentiment = data?.sentiment || {};
  const levShare = Number(sentiment.leverageSharePct ?? 50);
  const counts = data?.countsByCategory || {};

  return (
    <div className="h-full overflow-y-auto custom-scrollbar bg-[var(--theme-bg)] text-[var(--theme-text)] p-3 sm:p-6">
      <div className="w-full max-w-[1680px] mx-auto space-y-4">
        {/* 헤더 */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 sm:p-5 shadow-lg">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 mb-1.5">
              <Layers size={12} />
              ETF RADAR · FLOW
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight">ETF 레이더</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              국내 상장 ETF {data?.totalCount ? `${Number(data.totalCount).toLocaleString()}개` : ''} 실시간 거래대금 · 괴리율 · 테마 자금 흐름 · 쉬운 한 줄 설명 (KIS 쿼터 0회)
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            {data?.updatedAt && (
              <span className="text-[11px] font-mono text-slate-400">{data.updatedAt.slice(11, 16)} 기준</span>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || rankingLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] hover:border-[var(--theme-point)] text-xs font-bold transition-all"
            >
              <RefreshCw size={14} className={loading || rankingLoading ? 'animate-spin' : ''} />
              새로고침
            </button>
          </div>
        </div>

        {/* 상단 심리 게이지 & 요약 */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="lg:col-span-2 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between text-xs font-black">
              <span className="inline-flex items-center gap-1.5">
                <TrendingUp size={14} className="text-rose-400" />
                레버리지 vs 인버스2X 거래대금 심리
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                상승 베팅 {levShare.toFixed(1)}% · 하락 베팅 {(100 - levShare).toFixed(1)}%
              </span>
            </div>
            <div className="w-full h-3 rounded-full overflow-hidden bg-sky-500/30 flex border border-[var(--theme-border)]">
              <div className="h-full bg-gradient-to-r from-rose-500 to-rose-400 transition-all duration-500" style={{ width: `${Math.max(4, Math.min(96, levShare))}%` }} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => openDetail({ code: '122630', name: sentiment.leverageName || 'KODEX 레버리지' })}
                className="inline-flex items-center gap-1.5 font-bold hover:text-rose-300 transition-colors"
              >
                <span className="w-2 h-2 rounded-full bg-rose-400" />
                KODEX 레버리지 {fmtAmt(sentiment.leverageAmount)}
                <span className={classNames('font-mono', rateColor(sentiment.leverageRate))}>
                  ({fmtSignedPct(sentiment.leverageRate)})
                </span>
              </button>
              <button
                type="button"
                onClick={() => openDetail({ code: '252670', name: sentiment.inverseName || 'KODEX 200선물인버스2X' })}
                className="inline-flex items-center gap-1.5 font-bold hover:text-sky-300 transition-colors"
              >
                <span className="w-2 h-2 rounded-full bg-sky-400" />
                인버스2X {fmtAmt(sentiment.inverseAmount)}
                <span className={classNames('font-mono', rateColor(sentiment.inverseRate))}>
                  ({fmtSignedPct(sentiment.inverseRate)})
                </span>
              </button>
            </div>
          </div>

          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-col justify-between shadow-sm">
            <div className="text-[11px] font-bold text-slate-400">전체 ETF 거래대금 합계</div>
            <div className="text-2xl font-black font-mono text-[var(--theme-text)] mt-1">
              {data?.totalAmount ? fmtAmt(data.totalAmount) : '-'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              조회 결과 <b className="text-[var(--theme-text)]">{filtered.length.toLocaleString()}</b>종목 · 클릭 시 설명/구성종목 TOP10
            </div>
          </div>
        </div>

        {/* 네이버 ETF 스타일 조회조건 네모박스 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {RANKING_PRESETS.map((preset) => {
            const Icon = preset.icon;
            const active = activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={classNames(
                  'text-left rounded-2xl border p-3 sm:p-3.5 transition-all bg-gradient-to-br relative overflow-hidden',
                  active
                    ? `${preset.accent} shadow-lg ring-1 ring-white/15 scale-[1.01]`
                    : 'from-[var(--theme-header)] to-[var(--theme-header)] border-[var(--theme-border)] text-[var(--theme-text)] hover:border-[var(--theme-point)]/60'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-[13px] font-black tracking-tight">{preset.label}</span>
                  <Icon size={15} className={active ? 'opacity-100' : 'text-slate-500'} />
                </div>
                <div className={classNames('text-[10px] mt-1 font-bold', active ? 'opacity-90' : 'text-slate-400')}>
                  {preset.desc}
                </div>
                {active && (
                  <span className="inline-block mt-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-black bg-black/25 border border-white/10">
                    선택됨
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 필터 · 조회조건 · 검색 · 정렬 */}
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-3 sm:p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-black text-slate-500 mr-1 whitespace-nowrap">조회조건</span>
            {RANKING_PRESETS.map((preset) => {
              const active = activePreset === preset.id;
              return (
                <button
                  key={`chip-${preset.id}`}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black transition-all border whitespace-nowrap',
                    active
                      ? 'bg-[var(--theme-point)] text-white border-transparent shadow'
                      : 'bg-[var(--theme-bg)] text-slate-300 border-[var(--theme-border)] hover:border-[var(--theme-point)]/60 hover:text-[var(--theme-text)]'
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--theme-border)]/60">
            <span className="text-[10px] font-black text-slate-500 mr-1 whitespace-nowrap">분류</span>
            {CATEGORIES.map((cat) => {
              const cnt = cat === '전체' ? data?.totalCount : counts[cat];
              const isSelected = !isRankingMode && category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setActivePreset('all');
                    setCategory(cat);
                    setPage(1);
                  }}
                  className={classNames(
                    'px-3 py-1.5 rounded-xl text-[11px] font-black transition-all border whitespace-nowrap',
                    isSelected
                      ? 'bg-[var(--theme-point)] text-white border-transparent shadow'
                      : 'bg-[var(--theme-bg)] text-slate-400 border-[var(--theme-border)] hover:text-[var(--theme-text)]'
                  )}
                >
                  {cat}{cnt ? ` (${cnt})` : ''}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                placeholder={isRankingMode ? `${currentPresetMeta?.label || 'TOP 100'} 안에서 이름·코드·설명 검색 (전체 검색은 위 분류 클릭)` : 'ETF 이름, 코드, 설명 키워드 검색 (예: S&P500, 커버드콜, 반도체, 파킹)'}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] text-xs font-bold outline-none focus:border-[var(--theme-point)]"
              />
            </div>
            {isRankingMode ? (
              <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] text-[11px] font-bold text-slate-300 whitespace-nowrap">
                <span>{currentPresetMeta?.label} TOP 100</span>
                <button
                  type="button"
                  onClick={() => { setActivePreset('all'); setPage(1); }}
                  className="text-[var(--theme-point)] hover:underline font-black"
                >
                  전체 보기
                </button>
              </div>
            ) : (
              <select
                value={sortBy}
                onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                className="px-3 py-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] text-xs font-black outline-none focus:border-[var(--theme-point)] cursor-pointer"
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* ETF 목록 */}
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden shadow-sm">
          {(loading && !isRankingMode && !data) || (rankingLoading && isRankingMode && rankingData?.type !== activePreset) ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs font-bold text-slate-400">
              <Loader2 size={20} className="animate-spin text-[var(--theme-point)]" />
              {isRankingMode ? `${currentPresetMeta?.label || 'ETF 순위'} TOP 100 불러오는 중...` : '국내 전체 ETF 데이터 불러오는 중...'}
            </div>
          ) : paged.length === 0 ? (
            <div className="py-16 text-center text-xs font-bold text-slate-400">
              조건에 맞는 ETF가 없습니다.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[var(--theme-bg)] text-slate-400 border-b border-[var(--theme-border)]">
                  <tr>
                    <th className="text-center px-2.5 py-2.5 font-bold w-12">순위</th>
                    <th className="text-left px-3 py-2.5 font-bold">ETF명 · 쉬운 설명</th>
                    <th className="text-left px-2.5 py-2.5 font-bold hidden xl:table-cell">분류</th>
                    <th className="text-right px-3 py-2.5 font-bold">현재가</th>
                    <th className="text-right px-3 py-2.5 font-bold">등락률</th>
                    {isRankingMode && (
                      <th className={classNames('text-right px-3 py-2.5 font-bold whitespace-nowrap', activePreset === 'return1m' ? 'text-emerald-300' : 'hidden md:table-cell')}>
                        1개월
                      </th>
                    )}
                    <th className={classNames('text-right px-3 py-2.5 font-bold whitespace-nowrap', activePreset === 'return3m' ? 'text-indigo-300' : 'hidden sm:table-cell')}>
                      3개월
                    </th>
                    {isRankingMode && (
                      <th className={classNames('text-right px-3 py-2.5 font-bold whitespace-nowrap', activePreset === 'return6m' ? 'text-violet-300' : 'hidden md:table-cell')}>
                        6개월
                      </th>
                    )}
                    {!isRankingMode && (
                      <th className="text-right px-3 py-2.5 font-bold hidden sm:table-cell whitespace-nowrap">괴리율</th>
                    )}
                    {isRankingMode && (
                      <th className={classNames('text-right px-3 py-2.5 font-bold whitespace-nowrap', activePreset === 'trading' ? 'text-cyan-300' : 'hidden lg:table-cell')}>
                        거래량
                      </th>
                    )}
                    <th className={classNames('text-right px-3 py-2.5 font-bold whitespace-nowrap', activePreset === 'priceTop' ? 'text-amber-300' : '')}>
                      거래대금
                    </th>
                    <th className={classNames('text-right px-4 py-2.5 font-bold whitespace-nowrap', activePreset === 'aum' ? 'text-sky-300' : 'hidden lg:table-cell')}>
                      운용자산
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--theme-border)]">
                  {paged.map((it) => (
                    <tr
                      key={it.code}
                      onClick={() => openDetail(it)}
                      className="hover:bg-[var(--theme-bg)]/60 transition-colors cursor-pointer"
                    >
                      <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                        <span className={classNames('inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-lg text-[11px] font-black font-mono', rankBadgeClass(it.rank))}>
                          {it.rank}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 min-w-[190px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-black text-[var(--theme-text)]">{it.name}</span>
                          <span className="text-[10px] font-mono text-slate-500">{it.code}</span>
                          {it.isDividend && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-[9px] font-black">배당</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                          {isRankingMode && it.etfType ? `[${it.etfType}] ${it.summary}` : it.summary}
                        </div>
                      </td>
                      <td className="px-2.5 py-2.5 hidden xl:table-cell whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-300">
                          {it.category}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap">{fmtWon(it.nowVal)}</td>
                      <td className={classNames('px-3 py-2.5 text-right font-mono font-black whitespace-nowrap', rateColor(it.changeRate))}>
                        {fmtSignedPct(it.changeRate)}
                      </td>
                      {isRankingMode && (
                        <td className={classNames('px-3 py-2.5 text-right font-mono whitespace-nowrap', activePreset === 'return1m' ? 'font-black' : 'hidden md:table-cell', rateColor(it.return1m))}>
                          {fmtSignedPct(it.return1m)}
                        </td>
                      )}
                      <td className={classNames('px-3 py-2.5 text-right font-mono whitespace-nowrap', activePreset === 'return3m' ? 'font-black' : 'hidden sm:table-cell', rateColor(it.return3m))}>
                        {fmtSignedPct(it.return3m)}
                      </td>
                      {isRankingMode && (
                        <td className={classNames('px-3 py-2.5 text-right font-mono whitespace-nowrap', activePreset === 'return6m' ? 'font-black' : 'hidden md:table-cell', rateColor(it.return6m))}>
                          {fmtSignedPct(it.return6m)}
                        </td>
                      )}
                      {!isRankingMode && (
                        <td className={classNames('px-3 py-2.5 text-right font-mono hidden sm:table-cell whitespace-nowrap', Math.abs(it.disparityRate) >= 1.0 ? 'text-amber-400 font-bold' : 'text-slate-400')}>
                          {fmtSignedPct(it.disparityRate)}
                        </td>
                      )}
                      {isRankingMode && (
                        <td className={classNames('px-3 py-2.5 text-right font-mono whitespace-nowrap', activePreset === 'trading' ? 'font-black text-cyan-300' : 'hidden lg:table-cell text-slate-300')}>
                          {fmtVol(it.volume)}
                        </td>
                      )}
                      <td className={classNames('px-3 py-2.5 text-right font-mono whitespace-nowrap', activePreset === 'priceTop' ? 'font-black text-amber-300' : 'font-bold')}>
                        {fmtAmt(it.amount)}
                      </td>
                      <td className={classNames('px-4 py-2.5 text-right font-mono whitespace-nowrap', activePreset === 'aum' ? 'font-black text-sky-300' : 'hidden lg:table-cell text-slate-400')}>
                        {fmtCap(it.marketCap)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 페이지네이션 */}
          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-[var(--theme-border)] flex items-center justify-center gap-3 text-xs font-bold">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-[var(--theme-border)] disabled:opacity-30"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="font-mono text-slate-400">{page} / {totalPages}</span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-[var(--theme-border)] disabled:opacity-30"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ETF 상세 모달 */}
      {selectedEtf && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6" onClick={() => setSelectedEtf(null)}>
          <div
            className="w-full max-w-2xl max-h-[88dvh] overflow-y-auto custom-scrollbar bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-lg font-black">{detail?.name || selectedEtf.name}</span>
                  <span className="text-xs font-mono text-slate-400">{selectedEtf.code}</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {detail?.issuerName || ''}{detail?.baseIndex ? ` · 기초지수: ${detail.baseIndex}` : ''}
                </div>
              </div>
              <button type="button" onClick={() => setSelectedEtf(null)} className="p-1.5 rounded-lg hover:bg-[var(--theme-bg)] text-slate-400">
                <X size={18} />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs font-bold text-slate-400">
                <Loader2 size={18} className="animate-spin text-[var(--theme-point)]" />
                ETF 상세 설명 및 구성종목 불러오는 중...
              </div>
            ) : (
              <>
                {/* 공식 설명 */}
                <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3.5 space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-black text-[var(--theme-point)]">
                    <Info size={13} />
                    어떤 ETF인가요?
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--theme-text)]/90 whitespace-pre-line">
                    {detail?.summary || selectedEtf.summary || '운용사 상세 설명 정보가 없습니다.'}
                  </p>
                </div>

                {/* 핵심 수치 */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
                    <div className="text-[10px] text-slate-400 font-bold">총보수(연)</div>
                    <div className="font-mono font-black mt-0.5">{detail?.totalFee != null ? `${Number(detail.totalFee).toFixed(3)}%` : '-'}</div>
                  </div>
                  <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
                    <div className="text-[10px] text-slate-400 font-bold">괴리율</div>
                    <div className="font-mono font-black mt-0.5">{detail?.deviationRate != null ? `${detail.deviationSign || ''}${Number(detail.deviationRate).toFixed(2)}%` : '-'}</div>
                  </div>
                  <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
                    <div className="text-[10px] text-slate-400 font-bold">운용자산(순자산)</div>
                    <div className="font-mono font-black mt-0.5">{detail?.totalNav || '-'}</div>
                  </div>
                  <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
                    <div className="text-[10px] text-slate-400 font-bold">분배율(TTM)</div>
                    <div className="font-mono font-black mt-0.5 text-emerald-400">
                      {detail?.dividend?.yieldTtm != null ? `${Number(detail.dividend.yieldTtm).toFixed(2)}%` : '-'}
                    </div>
                  </div>
                </div>

                {/* 배당/자금 유입 */}
                {(detail?.dividend?.months || detail?.netInflow?.w1) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    {detail?.dividend?.months && (
                      <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
                        <div className="text-[10px] text-slate-400 font-bold">올해 분배금 지급월 · 주당 분배금</div>
                        <div className="font-bold mt-1">
                          {detail.dividend.months}월 · {Number(detail.dividend.perShareTtm || 0).toLocaleString()}원
                        </div>
                      </div>
                    )}
                    {detail?.netInflow?.w1 && (
                      <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3">
                        <div className="text-[10px] text-slate-400 font-bold">누적 자금 유입 (1주 / 1개월 / 3개월)</div>
                        <div className="font-mono font-bold mt-1">
                          {detail.netInflow.w1} / {detail.netInflow.m1} / {detail.netInflow.m3}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 구성종목 TOP 10 */}
                {Array.isArray(detail?.holdings) && detail.holdings.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-black">주요 구성종목 TOP {detail.holdings.length}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {detail.holdings.map((h) => (
                        <button
                          key={h.seq || h.name}
                          type="button"
                          onClick={() => {
                            if (h.code && /^[0-9A-Za-z]{6}$/.test(h.code)) {
                              setSelectedEtf(null);
                              navigate(`/stock/${h.code}`);
                            }
                          }}
                          className="flex items-center justify-between px-3 py-2 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)] hover:border-[var(--theme-point)] text-xs transition-colors"
                        >
                          <span className="font-bold truncate">
                            {h.seq}. {h.name}
                            {h.code ? <span className="ml-1.5 text-[10px] font-mono text-slate-500">{h.code}</span> : null}
                          </span>
                          <span className="font-mono font-black text-indigo-300 ml-2 shrink-0">{h.weight}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 최근 외인/기관 수급 */}
                {Array.isArray(detail?.dealTrends) && detail.dealTrends.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-black">최근 외인 · 기관 순매수</div>
                    <div className="overflow-x-auto rounded-xl border border-[var(--theme-border)]">
                      <table className="w-full text-[11px]">
                        <thead className="bg-[var(--theme-bg)] text-slate-400">
                          <tr>
                            <th className="text-left px-3 py-1.5">일자</th>
                            <th className="text-right px-3 py-1.5">종가</th>
                            <th className="text-right px-3 py-1.5">외국인</th>
                            <th className="text-right px-3 py-1.5">기관</th>
                            <th className="text-right px-3 py-1.5">개인</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--theme-border)] font-mono">
                          {detail.dealTrends.map((t) => (
                            <tr key={t.date}>
                              <td className="px-3 py-1.5 text-slate-400">{t.date ? `${t.date.slice(4, 6)}.${t.date.slice(6, 8)}` : '-'}</td>
                              <td className="px-3 py-1.5 text-right">{t.closePrice}</td>
                              <td className={classNames('px-3 py-1.5 text-right font-bold', String(t.foreign).startsWith('+') ? 'text-rose-400' : String(t.foreign).startsWith('-') ? 'text-sky-400' : 'text-slate-400')}>{t.foreign}</td>
                              <td className={classNames('px-3 py-1.5 text-right font-bold', String(t.organ).startsWith('+') ? 'text-rose-400' : String(t.organ).startsWith('-') ? 'text-sky-400' : 'text-slate-400')}>{t.organ}</td>
                              <td className="px-3 py-1.5 text-right text-slate-400">{t.individual}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEtf(null);
                      navigate(`/stock/${selectedEtf.code}`);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--theme-point)] hover:opacity-90 text-white text-xs font-black shadow"
                  >
                    <BarChart2 size={14} />
                    차트 · 공시 보기
                    <ArrowUpRight size={14} />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
