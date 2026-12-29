import React, { useEffect, useState, useMemo } from 'react';
import { getAuthHeader } from '../api/stockApi';
import { useNavigate } from 'react-router-dom';
import { Filter, Search, Loader2, ArrowUpRight, RefreshCw, BarChart3, RotateCcw, Info, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';
import classNames from 'classnames';

const CONDITION_CHIPS = [
  { id: 'fullBull', label: '완전정배열 (5>20>60)', color: 'emerald', tip: '5일 > 20일 > 60일 이동평균선 정배열 (추세 상승 구간)' },
  { id: 'midGolden', label: '중기골크 (20×60)', color: 'indigo', tip: '20일선이 60일선을 당일 상향 돌파 (중기 추세 전환)' },
  { id: 'shortGolden', label: '단기골크 (5×20)', color: 'cyan', tip: '5일선이 20일선을 당일 상향 돌파 (단기 반등 신호)' },
  { id: 'dualBuy', label: '외인·기관 쌍끌이', color: 'fuchsia', tip: '외국인과 기관이 당일 동시 순매수(+)' },
  { id: 'foreignBuy', label: '외인 순매수', color: 'rose', tip: '외국인 당일 순매수(+)' },
  { id: 'instBuy', label: '기관 순매수', color: 'amber', tip: '기관 당일 순매수(+)' },
  { id: 'volSurge', label: '거래량 2배↑', color: 'orange', tip: '직전 5거래일 평균 거래량 대비 당일 거래량 2배 이상' },
  { id: 'nearHigh', label: '60일 신고가 근접(-5%)', color: 'violet', tip: '최근 60거래일 최고 종가 대비 -5% 이내' },
  { id: 'oversoldBounce', label: '낙폭 반등 초입', color: 'sky', tip: '최근 5거래일 -7% 이하 하락 후 당일 양봉 반등(+)' },
];

const AMT_OPTIONS = [
  { v: 0, l: '전체' },
  { v: 50, l: '50억↑' },
  { v: 100, l: '100억↑' },
  { v: 300, l: '300억↑' },
  { v: 500, l: '500억↑' },
];

const CHIP_ACTIVE_STYLE = {
  emerald: 'bg-emerald-600 border-emerald-500 text-white shadow-emerald-600/30',
  indigo: 'bg-indigo-600 border-indigo-500 text-white shadow-indigo-600/30',
  cyan: 'bg-cyan-600 border-cyan-500 text-white shadow-cyan-600/30',
  fuchsia: 'bg-fuchsia-600 border-fuchsia-500 text-white shadow-fuchsia-600/30',
  rose: 'bg-rose-600 border-rose-500 text-white shadow-rose-600/30',
  amber: 'bg-amber-600 border-amber-500 text-white shadow-amber-600/30',
  orange: 'bg-orange-600 border-orange-500 text-white shadow-orange-600/30',
  violet: 'bg-violet-600 border-violet-500 text-white shadow-violet-600/30',
  sky: 'bg-sky-600 border-sky-500 text-white shadow-sky-600/30',
};

export default function StockScreener() {
  const navigate = useNavigate();
  const [selectedConds, setSelectedConds] = useState(['fullBull', 'dualBuy']);
  const [minAmountBil, setMinAmountBil] = useState(100);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState('tradeAmtBil');
  const [sortDir, setSortDir] = useState('desc');
  const [showHelp, setShowHelp] = useState(false);
  const [data, setData] = useState({ asOfDate: '', liveCount: 0, liveAsOfAt: '', universeCount: 0, totalMatched: 0, items: [] });
  const [loading, setLoading] = useState(true);
  const PRESET_KEY = 'stockplus_screener_presets_v1';
  const [presets, setPresets] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('stockplus_screener_presets_v1') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  });

  const saveCurrentPreset = () => {
    const name = window.prompt('저장할 프리셋 이름을 입력하세요 (예: 중기골크 쌍끌이)');
    if (!name || !name.trim()) return;
    const next = [...presets.filter((p) => p.name !== name.trim()), { name: name.trim(), conds: selectedConds, minAmountBil }];
    setPresets(next);
    try { localStorage.setItem(PRESET_KEY, JSON.stringify(next)); } catch {}
  };

  const applyPreset = (p) => {
    setSelectedConds(Array.isArray(p.conds) ? p.conds : []);
    setMinAmountBil(Number(p.minAmountBil || 0));
  };

  const deletePreset = (name) => {
    const next = presets.filter((p) => p.name !== name);
    setPresets(next);
    try { localStorage.setItem(PRESET_KEY, JSON.stringify(next)); } catch {}
  };

  useEffect(() => {
    const role = localStorage.getItem('role');
    if (role !== 'ADMIN') navigate('/');
  }, [navigate]);

  const fetchScreener = async (conds = selectedConds, minAmt = minAmountBil, q = searchTerm) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        conditions: conds.join(','),
        minAmountBil: String(minAmt),
        q: q.trim(),
        limit: '150',
      });
      const res = await fetch(`/api/admin/intelligence/screener?${qs.toString()}`, {
        headers: getAuthHeader(),
      });
      if (res.ok) setData(await res.json());
    } catch (e) {
      console.error('Screener error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => fetchScreener(), 120);
    return () => clearTimeout(t);
  }, [selectedConds, minAmountBil, searchTerm]);

  const toggleCond = (id) => {
    setSelectedConds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const resetFilters = () => {
    setSelectedConds([]);
    setMinAmountBil(0);
    setSearchTerm('');
  };

  const toggleSort = (key, isText = false) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(isText ? 'asc' : 'desc');
    }
  };

  const sortedItems = useMemo(() => {
    const list = [...(data.items || [])];
    const mul = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (typeof av === 'number' || typeof bv === 'number') {
        return (Number(av || 0) - Number(bv || 0)) * mul;
      }
      return String(av || '').localeCompare(String(bv || ''), 'ko') * mul;
    });
    return list;
  }, [data.items, sortBy, sortDir]);

  const hasLiveOverlay = Number(data.liveCount || 0) > 0;
  const liveTimeLabel = data.liveAsOfAt ? String(data.liveAsOfAt).slice(11, 16) : '';

  const SortTh = ({ label, col, align = 'right', isText = false, className = '', title = '' }) => {
    const active = sortBy === col;
    return (
      <th
        onClick={() => toggleSort(col, isText)}
        title={title}
        className={classNames(
          'px-3 py-3 cursor-pointer select-none hover:text-indigo-300 transition-colors whitespace-nowrap',
          align === 'left' ? 'text-left' : 'text-right',
          active ? 'text-indigo-400' : '',
          className
        )}
      >
        <span className={classNames('inline-flex items-center gap-1', align === 'left' ? 'justify-start' : 'justify-end')}>
          {label}
          {active ? (
            sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />
          ) : (
            <ArrowUpDown size={10} className="opacity-40" />
          )}
        </span>
      </th>
    );
  };

  return (
    <div className="flex-1 bg-[var(--theme-bg)] transition-colors duration-500 pt-4 px-3 lg:pt-8 lg:px-10 h-[100dvh] lg:h-full flex flex-col gap-4 overflow-hidden pb-20 lg:pb-8">
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 shadow-lg">
            <Filter className="text-indigo-400" size={26} />
          </div>
          <div>
            <h1 className="text-xl lg:text-3xl font-black text-[var(--theme-text)] tracking-tight uppercase italic">
              조건검색 <span className="text-indigo-500 not-italic font-sans">Screener</span>
            </h1>
            <p className="text-[11px] font-bold text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>전체 {Number(data.universeCount || 0).toLocaleString()}종목</span>
              <span>· 확정 수급 기준일 {data.asOfDate || '-'}</span>
              {hasLiveOverlay && (
                <>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-black">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    장중 시세 {Number(data.liveCount).toLocaleString()}건 반영{liveTimeLabel ? ` (${liveTimeLabel})` : ''}
                  </span>
                  <span className="text-amber-400/90 text-[10.5px] font-black">
                    · 거래대금·거래량배수·외인·기관·고점대비·조건필터는 전일 확정 기준
                  </span>
                </>
              )}
              <span>· 매칭 <span className="text-indigo-400 font-black">{Number(data.totalMatched || 0).toLocaleString()}</span>건</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={15} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="종목명 또는 코드..."
              className="w-full bg-[var(--theme-header)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-black rounded-xl pl-9 pr-3 py-2 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            onClick={resetFilters}
            className="px-3 py-2 rounded-xl bg-[var(--theme-header)] border border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)] text-xs font-black flex items-center gap-1"
            title="필터 초기화"
          >
            <RotateCcw size={14} /> 초기화
          </button>
          <button
            onClick={() => setShowHelp((v) => !v)}
            className={classNames(
              'p-2 rounded-xl bg-[var(--theme-header)] border text-xs font-black',
              showHelp ? 'border-indigo-500 text-indigo-400' : 'border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
            )}
            title="조건 및 컬럼 설명 보기/숨기기"
          >
            <Info size={16} />
          </button>
          <button
            onClick={() => fetchScreener()}
            className="p-2 rounded-xl bg-[var(--theme-header)] border border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

      {showHelp && (
        <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-2xl px-4 py-3 text-[11px] shrink-0 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-black text-indigo-300 flex items-center gap-1.5"><Info size={13} /> 조건검색 스크리너 사용법</span>
            <button onClick={() => setShowHelp(false)} className="text-[10px] font-black text-slate-400 hover:text-white px-2 py-0.5 rounded border border-slate-700">닫기</button>
          </div>
          <p className="font-bold text-slate-300">
            선택한 조건 칩은 <b>AND(모두 충족)</b> 방식으로 필터링됩니다. 각 조건 칩에 마우스를 올리면 상세 기준이 표시되며, 표 헤더를 클릭해 모든 컬럼을 오름/내림차순(▲/▼)으로 정렬할 수 있습니다.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-0.5 text-slate-400 font-semibold pt-0.5">
            {CONDITION_CHIPS.map((c) => (
              <div key={c.id}><b className="text-slate-200">{c.label}</b>: {c.tip}</div>
            ))}
            <div><b className="text-slate-200">고점대비</b>: 60일 최고 종가 대비 현재가 이격(%)</div>
            <div><b className="text-slate-200">거래량배수</b>: 직전 5일 평균 거래량 대비 배수</div>
          </div>
        </div>
      )}

      {/* 조건 칩 & 거래대금 필터 */}
      <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-col gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[var(--theme-border)]/50">
          <span className="text-[10px] font-black text-slate-500 uppercase mr-1">내 프리셋:</span>
          {presets.map((p) => (
            <span key={p.name} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-black text-indigo-300">
              <button onClick={() => applyPreset(p)} className="hover:text-white">{p.name}</button>
              <button onClick={() => deletePreset(p.name)} className="text-slate-400 hover:text-rose-400 ml-0.5" title="삭제">×</button>
            </span>
          ))}
          <button
            onClick={saveCurrentPreset}
            className="px-2 py-0.5 rounded-lg bg-[var(--theme-bg)] border border-dashed border-[var(--theme-border)] text-[10px] font-black text-slate-400 hover:text-[var(--theme-text)] hover:border-indigo-500"
          >
            + 현재 조건 저장
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {CONDITION_CHIPS.map((c) => {
            const active = selectedConds.includes(c.id);
            return (
              <button
                key={c.id}
                title={c.tip}
                onClick={() => toggleCond(c.id)}
                className={classNames(
                  'px-3 py-1.5 rounded-xl text-[11px] font-black border transition-all shadow-sm',
                  active
                    ? CHIP_ACTIVE_STYLE[c.color]
                    : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
                )}
              >
                {c.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--theme-border)]/50">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-black text-slate-500 uppercase mr-1">거래대금:</span>
            {AMT_OPTIONS.map((o) => (
              <button
                key={o.v}
                onClick={() => setMinAmountBil(o.v)}
                className={classNames(
                  'px-2.5 py-1 rounded-lg text-[10.5px] font-black border transition-all',
                  minAmountBil === o.v
                    ? 'bg-slate-200 text-slate-900 border-slate-200'
                    : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
                )}
              >
                {o.l}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-black text-slate-500 uppercase mr-1">정렬:</span>
            {[
              { k: 'tradeAmtBil', l: '거래대금' },
              { k: 'foreignAmtBil', l: '외인순매수' },
              { k: 'instAmtBil', l: '기관순매수' },
              { k: 'volSurge', l: '거래량배수' },
              { k: hasLiveOverlay ? 'displayChangeRate' : 'changeRate', l: hasLiveOverlay ? '장중등락률' : '등락률' },
            ].map((s) => (
              <button
                key={s.k}
                onClick={() => toggleSort(s.k)}
                className={classNames(
                  'px-2.5 py-1 rounded-lg text-[10.5px] font-black border transition-all',
                  sortBy === s.k
                    ? 'bg-indigo-600/20 border-indigo-500/50 text-indigo-400'
                    : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
                )}
              >
                {s.l}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 결과 테이블 */}
      <div className="flex-1 min-h-0 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden flex flex-col">
        {loading ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-slate-400 text-sm font-black">
            <Loader2 className="animate-spin" size={20} /> 전 종목 스캔 중...
          </div>
        ) : sortedItems.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-slate-500 text-sm font-bold p-8 text-center">
            선택한 조건을 모두 만족하는 종목이 없습니다. 조건 칩을 일부 해제해 보세요.
          </div>
        ) : (
          <div className="flex-1 overflow-auto custom-scrollbar">
            <table className="w-full text-right text-xs font-bold border-collapse">
              <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase sticky top-0 z-10">
                <tr>
                  <SortTh label="종목" col="stockName" align="left" isText />
                  <SortTh
                    label={hasLiveOverlay ? '현재가' : '종가'}
                    col={hasLiveOverlay ? 'displayPrice' : 'closePrice'}
                    title={hasLiveOverlay ? '장중 최신 수집가 (아래 작은 글씨는 전일 확정 종가)' : '확정 종가'}
                  />
                  <SortTh
                    label={hasLiveOverlay ? '장중등락' : '등락률'}
                    col={hasLiveOverlay ? 'displayChangeRate' : 'changeRate'}
                    title={hasLiveOverlay ? '전일 확정 종가 대비 장중 등락률' : '전일 대비 등락률'}
                  />
                  <SortTh label={hasLiveOverlay ? '거래대금(억)·전일' : '거래대금(억)'} col="tradeAmtBil" title={hasLiveOverlay ? '전일 확정 기준' : ''} />
                  <SortTh label={hasLiveOverlay ? '거래량배수·전일' : '거래량배수'} col="volSurge" title={hasLiveOverlay ? '전일 확정 기준' : ''} />
                  <SortTh label={hasLiveOverlay ? '외인(억)·전일' : '외인(억)'} col="foreignAmtBil" title={hasLiveOverlay ? '전일 확정 수급 기준' : ''} />
                  <SortTh label={hasLiveOverlay ? '기관(억)·전일' : '기관(억)'} col="instAmtBil" title={hasLiveOverlay ? '전일 확정 수급 기준' : ''} />
                  <SortTh label={hasLiveOverlay ? '고점대비·전일' : '고점대비'} col="highGapPct" className="hidden md:table-cell" title={hasLiveOverlay ? '전일 확정 기준' : ''} />
                  <th className="px-3 py-3 text-left hidden lg:table-cell">충족 태그</th>
                  <th className="px-3 py-3 text-center">수급</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--theme-border)]/40">
                {sortedItems.map((item) => (
                  <tr
                    key={item.stockCode}
                    onClick={() => navigate(`/stock/${item.stockCode}`, { state: { fromLabel: '조건검색 스크리너' } })}
                    className="hover:bg-[var(--theme-point)]/5 cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2.5 text-left whitespace-nowrap">
                      <div className="font-black text-[var(--theme-text)] flex items-center gap-1">
                        {item.stockName} <ArrowUpRight size={12} className="text-slate-500" />
                      </div>
                      <div className="text-[10px] text-slate-500">{item.stockCode}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--theme-text)] whitespace-nowrap">
                      {item.hasLive ? (
                        <div>
                          <div className="font-black text-[var(--theme-text)]">{Number(item.livePrice).toLocaleString()}</div>
                          <div className="text-[9.5px] font-bold text-slate-500">전일 {Number(item.closePrice).toLocaleString()}</div>
                        </div>
                      ) : (
                        Number(item.closePrice).toLocaleString()
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {item.hasLive ? (
                        <div>
                          <div className={classNames('font-black', item.liveChangeRate > 0 ? 'text-rose-500' : item.liveChangeRate < 0 ? 'text-blue-500' : 'text-slate-400')}>
                            {item.liveChangeRate > 0 ? '+' : ''}{Number(item.liveChangeRate).toFixed(2)}%
                          </div>
                          <div className="text-[9.5px] font-bold text-slate-500">
                            전일 {item.changeRate > 0 ? '+' : ''}{Number(item.changeRate).toFixed(2)}%
                          </div>
                        </div>
                      ) : (
                        <span className={classNames(item.changeRate > 0 ? 'text-rose-500' : item.changeRate < 0 ? 'text-blue-500' : 'text-slate-400')}>
                          {item.changeRate > 0 ? '+' : ''}{Number(item.changeRate).toFixed(2)}%
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[var(--theme-text)] whitespace-nowrap">{Number(item.tradeAmtBil).toLocaleString()}</td>
                    <td className={classNames('px-3 py-2.5 whitespace-nowrap', item.volSurge >= 2 ? 'text-orange-500 font-black' : 'text-slate-400')}>
                      {Number(item.volSurge).toFixed(2)}x
                    </td>
                    <td className={classNames('px-3 py-2.5 whitespace-nowrap', item.foreignAmtBil > 0 ? 'text-rose-500' : item.foreignAmtBil < 0 ? 'text-blue-500' : 'text-slate-400')}>
                      {item.foreignAmtBil > 0 ? '+' : ''}{Number(item.foreignAmtBil).toFixed(1)}
                    </td>
                    <td className={classNames('px-3 py-2.5 whitespace-nowrap', item.instAmtBil > 0 ? 'text-amber-500' : item.instAmtBil < 0 ? 'text-cyan-500' : 'text-slate-400')}>
                      {item.instAmtBil > 0 ? '+' : ''}{Number(item.instAmtBil).toFixed(1)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400 hidden md:table-cell whitespace-nowrap">{Number(item.highGapPct).toFixed(1)}%</td>
                    <td className="px-3 py-2.5 text-left hidden lg:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {(item.tags || []).slice(0, 4).map((t) => (
                          <span key={t} className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-400 text-[10px] font-black">
                            {t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => navigate(`/admin/smart-money?tab=timeline&code=${item.stockCode}`)}
                        className="p-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-400"
                        title="수급 타임라인 보기"
                      >
                        <BarChart3 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
