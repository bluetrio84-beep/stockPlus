import React, { useEffect, useState, useMemo } from 'react';
import { getAuthHeader } from '../api/stockApi';
import { useNavigate } from 'react-router-dom';
import { Filter, Search, Loader2, ArrowUpRight, RefreshCw, BarChart3, RotateCcw } from 'lucide-react';
import classNames from 'classnames';

const CONDITION_CHIPS = [
  { id: 'fullBull', label: '완전정배열 (5>20>60)', color: 'emerald' },
  { id: 'midGolden', label: '중기골크 (20×60)', color: 'indigo' },
  { id: 'shortGolden', label: '단기골크 (5×20)', color: 'cyan' },
  { id: 'dualBuy', label: '외인·기관 쌍끌이', color: 'fuchsia' },
  { id: 'foreignBuy', label: '외인 순매수', color: 'rose' },
  { id: 'instBuy', label: '기관 순매수', color: 'amber' },
  { id: 'volSurge', label: '거래량 2배↑', color: 'orange' },
  { id: 'nearHigh', label: '60일 신고가 근접(-5%)', color: 'violet' },
  { id: 'oversoldBounce', label: '낙폭 반등 초입', color: 'sky' },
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
  const [data, setData] = useState({ asOfDate: '', universeCount: 0, totalMatched: 0, items: [] });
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

  const sortedItems = useMemo(() => {
    const list = [...(data.items || [])];
    list.sort((a, b) => Number(b[sortBy] || 0) - Number(a[sortBy] || 0));
    return list;
  }, [data.items, sortBy]);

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
            <p className="text-[11px] font-bold text-slate-500 mt-0.5">
              전체 {Number(data.universeCount || 0).toLocaleString()}종목 확정 일봉 기준 · 기준일 {data.asOfDate || '-'} · 매칭 <span className="text-indigo-400 font-black">{Number(data.totalMatched || 0).toLocaleString()}</span>건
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
            onClick={() => fetchScreener()}
            className="p-2 rounded-xl bg-[var(--theme-header)] border border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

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
              { k: 'changeRate', l: '등락률' },
            ].map((s) => (
              <button
                key={s.k}
                onClick={() => setSortBy(s.k)}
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
                  <th className="px-3 py-3 text-left">종목</th>
                  <th className="px-3 py-3">종가</th>
                  <th className="px-3 py-3">등락률</th>
                  <th className="px-3 py-3">거래대금(억)</th>
                  <th className="px-3 py-3">거래량배수</th>
                  <th className="px-3 py-3">외인(억)</th>
                  <th className="px-3 py-3">기관(억)</th>
                  <th className="px-3 py-3 hidden md:table-cell">고점대비</th>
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
                    <td className="px-3 py-2.5 text-[var(--theme-text)] whitespace-nowrap">{Number(item.closePrice).toLocaleString()}</td>
                    <td className={classNames('px-3 py-2.5 whitespace-nowrap', item.changeRate > 0 ? 'text-rose-500' : item.changeRate < 0 ? 'text-blue-500' : 'text-slate-400')}>
                      {item.changeRate > 0 ? '+' : ''}{Number(item.changeRate).toFixed(2)}%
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
