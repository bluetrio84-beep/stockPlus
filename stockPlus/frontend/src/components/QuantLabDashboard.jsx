import React, { useEffect, useMemo, useState } from 'react';
import { getAuthHeader } from '../api/stockApi';
import { useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, Cell
} from 'recharts';
import {
  Layers, Flame, Loader2, ArrowUpRight, RefreshCw, Radar, Target, Scale, ShieldAlert, TrendingUp, Info, ArrowUp, ArrowDown, ArrowUpDown
} from 'lucide-react';
import classNames from 'classnames';

const TAB_HELP = {
  anomaly: {
    title: '이상수급 레이더 (거래대금 폭발)',
    summary: '최근 20거래일 평균 대비 평소보다 거래대금이 크게 터지면서 외인·기관 자금이 동시에 유입된 종목을 포착합니다.',
    items: [
      '20일 대비 배수: 당일 거래대금 ÷ 직전 20거래일 평균 거래대금 (3배↑ 이상 시 의미 있는 관심 신호)',
      '세력 비중: 당일 거래대금 중 외인+기관 순매수 금액이 차지하는 비율 (%)',
      '쌍끌이 배지: 외국인과 기관이 당일 모두 순매수(+)인 종목',
    ],
  },
  vwap: {
    title: '세력평단 눌림목 (20일 VWAP)',
    summary: '최근 20거래일 중 외인+기관 순매수일(3일↑)의 가중 평균 매수 단가 대비 현재가가 근접한 종목을 찾습니다.',
    items: [
      '20일 세력평단: 메이저가 최근 20일간 사 모은 평균 단가(추정 지지선)',
      '평단 괴리: (현재가 - 세력평단) ÷ 세력평단 × 100 (-3% ~ +2%가 손익비 양호 구간)',
      '정렬 기준: 20일 누적 순매수 금액(외인+기관 합산) 큰 순',
    ],
  },
  divergence: {
    title: '쌍끌이 vs 개인 쏠림 (수급 괴리)',
    summary: '메이저가 매집하고 개인이 파는 종목(좌측)과 개인만 사고 메이저가 파는 종목(우측)을 동시에 비교합니다.',
    items: [
      '좌측(매집 우위): 외인+기관 동시 순매수 & 개인 순매도 TOP 20',
      '우측(설거지 경보): 개인 순매수 & 외인+기관 합산 순매도 TOP 20',
      '수익: 당일은 전일 대비 당일 등락률, 5/10/20거래일은 구간 첫날 종가 대비 마지막날 종가 수익률',
    ],
  },
  sector: {
    title: '업종 수급 로테이션 (79개 업종)',
    summary: '어떤 업종(섹터)으로 외인·기관 자금이 몰리고 빠지는지 기간별 합산 금액으로 확인합니다.',
    items: [
      '합산(억): 업종 내 종목들의 외인+기관 순매수 금액 총합',
      '평균수익 / 상승비율: 구간 내 업종 소속 종목 평균 등락률 및 상승 종목 비중',
      '수급 주도주 TOP 3: 해당 업종에서 메이저 순매수가 가장 컸던 대표 종목',
    ],
  },
  streak: {
    title: '연속 순매수 매집 랭킹',
    summary: '최신 거래일부터 거꾸로 며칠 연속으로 하루도 안 빠지고 순매수 중인지 스캔합니다.',
    items: [
      '연속일수: 외국인 / 기관 / 쌍끌이 기준 끊김 없는 연속 순매수 거래일 수',
      '누적금액(억): 연속 순매수 기간 동안 사 모은 총 금액 (기본 정렬: 누적금액순)',
      '기간수익: 연속 매집 시작 직전 종가 대비 현재 종가 수익률',
    ],
  },
};

export default function QuantLabDashboard() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('anomaly'); // 'anomaly' | 'vwap' | 'divergence' | 'sector' | 'streak'
  const [showHelp, setShowHelp] = useState(true);

  // Tab: 거래대금 폭발 · 이상수급 레이더
  const [anomMult, setAnomMult] = useState(3.0);
  const [anomMinSmart, setAnomMinSmart] = useState(5.0);
  const [anomData, setAnomData] = useState({ asOfDate: '', totalMatched: 0, items: [] });
  const [anomLoading, setAnomLoading] = useState(false);
  const [anomSort, setAnomSort] = useState({ key: 'amtMult', dir: 'desc' });

  // Tab: 세력 평단(20일 VWAP) 근접 · 눌림목
  const [vwapRange, setVwapRange] = useState('-3,2'); // '-3,2' | '-5,0' | '-2,3' | '0,5'
  const [vwapMinSmart, setVwapMinSmart] = useState(10.0);
  const [vwapData, setVwapData] = useState({ asOfDate: '', startDate: '', totalMatched: 0, items: [] });
  const [vwapLoading, setVwapLoading] = useState(false);
  const [vwapSort, setVwapSort] = useState({ key: 'netSmartBil', dir: 'desc' });

  // Tab: 쌍끌이 vs 개인 쏠림 역발상
  const [divDays, setDivDays] = useState(1);
  const [divData, setDivData] = useState({ startDate: '', endDate: '', dualBuy: [], retailTrap: [] });
  const [divLoading, setDivLoading] = useState(false);

  // Tab: 업종 수급 로테이션
  const [sectorDays, setSectorDays] = useState(5);
  const [sectorData, setSectorData] = useState({ startDate: '', endDate: '', totalIndustries: 0, items: [] });
  const [sectorLoading, setSectorLoading] = useState(false);

  // Tab: 연속 순매수 랭킹
  const [streakType, setStreakType] = useState('foreign'); // 'foreign' | 'inst' | 'dual'
  const [streakMinDays, setStreakMinDays] = useState(3);
  const [streakSort, setStreakSort] = useState('amount'); // 'amount' | 'streak'
  const [streakData, setStreakData] = useState({ asOfDate: '', totalMatched: 0, items: [] });
  const [streakLoading, setStreakLoading] = useState(false);

  useEffect(() => {
    if (localStorage.getItem('role') !== 'ADMIN') navigate('/');
  }, [navigate]);

  const loadAnomaly = async (m = anomMult, s = anomMinSmart) => {
    setAnomLoading(true);
    try {
      const res = await fetch(`/api/admin/intelligence/volume-anomaly?minMult=${m}&minSmartBil=${s}&limit=60`, { headers: getAuthHeader() });
      if (res.ok) setAnomData(await res.json());
    } finally { setAnomLoading(false); }
  };

  const loadVwap = async (range = vwapRange, s = vwapMinSmart) => {
    const [minG, maxG] = range.split(',');
    setVwapLoading(true);
    try {
      const res = await fetch(`/api/admin/intelligence/vwap-pullback?minGap=${minG}&maxGap=${maxG}&minSmartBil=${s}&limit=60`, { headers: getAuthHeader() });
      if (res.ok) setVwapData(await res.json());
    } finally { setVwapLoading(false); }
  };

  const loadDivergence = async (d = divDays) => {
    setDivLoading(true);
    try {
      const res = await fetch(`/api/admin/intelligence/flow-divergence?days=${d}&limit=20`, { headers: getAuthHeader() });
      if (res.ok) setDivData(await res.json());
    } finally { setDivLoading(false); }
  };

  const loadSector = async (d = sectorDays) => {
    setSectorLoading(true);
    try {
      const res = await fetch(`/api/admin/intelligence/sector-rotation?days=${d}`, { headers: getAuthHeader() });
      if (res.ok) setSectorData(await res.json());
    } finally { setSectorLoading(false); }
  };

  const loadStreak = async (t = streakType, md = streakMinDays, s = streakSort) => {
    setStreakLoading(true);
    try {
      const res = await fetch(`/api/admin/intelligence/consecutive-buy?type=${t}&minDays=${md}&sort=${s}&limit=80`, { headers: getAuthHeader() });
      if (res.ok) setStreakData(await res.json());
    } finally { setStreakLoading(false); }
  };

  useEffect(() => {
    if (activeTab === 'anomaly') loadAnomaly(anomMult, anomMinSmart);
  }, [activeTab, anomMult, anomMinSmart]);

  useEffect(() => {
    if (activeTab === 'vwap') loadVwap(vwapRange, vwapMinSmart);
  }, [activeTab, vwapRange, vwapMinSmart]);

  useEffect(() => {
    if (activeTab === 'divergence') loadDivergence(divDays);
  }, [activeTab, divDays]);

  useEffect(() => {
    if (activeTab === 'sector') loadSector(sectorDays);
  }, [activeTab, sectorDays]);

  useEffect(() => {
    if (activeTab === 'streak') loadStreak(streakType, streakMinDays, streakSort);
  }, [activeTab, streakType, streakMinDays, streakSort]);

  const goStock = (stockCode, stockName) =>
    navigate(`/stock/${stockCode}`, { state: { stockName, fromLabel: '퀀트LAB' } });

  const toggleSort = (setter, key, isText = false) => {
    setter((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: isText ? 'asc' : 'desc' }
    );
  };

  const sortRows = (items, sort) => {
    const arr = [...(items || [])];
    const mul = sort.dir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (typeof av === 'number' || typeof bv === 'number') {
        return (Number(av || 0) - Number(bv || 0)) * mul;
      }
      return String(av || '').localeCompare(String(bv || ''), 'ko') * mul;
    });
    return arr;
  };

  const sortedAnomItems = useMemo(() => sortRows(anomData.items, anomSort), [anomData.items, anomSort]);
  const sortedVwapItems = useMemo(() => sortRows(vwapData.items, vwapSort), [vwapData.items, vwapSort]);

  const SortTh = ({ label, col, sort, onToggle, align = 'right', isText = false }) => {
    const active = sort.key === col;
    return (
      <th
        onClick={() => onToggle(col, isText)}
        className={classNames(
          'px-3 py-2.5 cursor-pointer select-none hover:text-indigo-300 transition-colors whitespace-nowrap',
          align === 'left' ? 'text-left' : 'text-right',
          active ? 'text-indigo-300' : ''
        )}
      >
        <span className={classNames('inline-flex items-center gap-1', align === 'left' ? 'justify-start' : 'justify-end')}>
          {label}
          {active ? (
            sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />
          ) : (
            <ArrowUpDown size={10} className="opacity-40" />
          )}
        </span>
      </th>
    );
  };

  const sectorChartData = (sectorData.items || []).slice(0, 15).map((x) => ({
    name: x.industryName.length > 7 ? `${x.industryName.slice(0, 7)}…` : x.industryName,
    fullName: x.industryName,
    smartBil: x.smartBil,
    foreignBil: x.foreignBil,
    instBil: x.instBil,
  }));

  const tabs = [
    { id: 'anomaly', label: '이상수급 레이더', icon: Radar },
    { id: 'vwap', label: '세력평단 눌림목', icon: Target },
    { id: 'divergence', label: '쌍끌이 vs 개인', icon: Scale },
    { id: 'sector', label: '업종 로테이션', icon: Layers },
    { id: 'streak', label: '연속 순매수', icon: Flame },
  ];

  return (
    <div className="flex-1 bg-[var(--theme-bg)] transition-colors duration-500 pt-4 px-3 lg:pt-8 lg:px-10 h-[100dvh] lg:h-full flex flex-col gap-4 overflow-y-auto custom-scrollbar pb-24 lg:pb-10">
      <header className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 shadow-lg">
            <Layers className="text-indigo-400" size={26} />
          </div>
          <div>
            <h1 className="text-xl lg:text-3xl font-black text-[var(--theme-text)] tracking-tight italic">
              퀀트 · 수급 <span className="text-indigo-500 not-italic">LAB</span>
            </h1>
            <p className="text-[11px] font-bold text-slate-500 mt-0.5">
              2,000종목 이상수급 · 20일 세력 VWAP 눌림목 · 수급 괴리 · 업종 로테이션 · 연속 매집
            </p>
          </div>
        </div>

        <div className="flex bg-[var(--theme-header)] p-1 rounded-xl border border-[var(--theme-border)] shadow-lg overflow-x-auto no-scrollbar shrink-0">
          {tabs.map((t) => (
            <button
              key={t.id}
              title={TAB_HELP[t.id]?.summary || ''}
              onClick={() => setActiveTab(t.id)}
              className={classNames(
                'px-3 py-2 rounded-lg text-[11px] lg:text-xs font-black flex items-center gap-1.5 whitespace-nowrap transition-all',
                activeTab === t.id ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-[var(--theme-text)]'
              )}
            >
              <t.icon size={14} /> {t.label}
            </button>
          ))}
          <button
            onClick={() => setShowHelp((v) => !v)}
            title="현재 탭 설명 보기/숨기기"
            className={classNames(
              'px-2.5 py-2 rounded-lg text-xs font-black flex items-center gap-1 whitespace-nowrap transition-all ml-1 border-l border-[var(--theme-border)]',
              showHelp ? 'text-indigo-400' : 'text-slate-500 hover:text-slate-300'
            )}
          >
            <Info size={14} />
          </button>
        </div>
      </header>

      {showHelp && TAB_HELP[activeTab] && (
        <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-2xl px-4 py-3 text-xs shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-black text-indigo-300">
                <Info size={14} /> {TAB_HELP[activeTab].title}
              </div>
              <p className="text-[11px] font-bold text-slate-300 leading-relaxed">{TAB_HELP[activeTab].summary}</p>
              <ul className="list-disc list-inside text-[11px] font-semibold text-slate-400 space-y-0.5 pt-0.5">
                {TAB_HELP[activeTab].items.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
            <button onClick={() => setShowHelp(false)} className="text-[10px] font-black text-slate-500 hover:text-slate-300 shrink-0 px-2 py-0.5 rounded border border-slate-700">
              닫기
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: 거래대금 폭발 · 이상수급 레이더 */}
      {activeTab === 'anomaly' && (
        <div className="space-y-4">
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-black text-slate-500 mr-1">거래대금 배수</span>
              {[2, 3, 5, 10].map((m) => (
                <button
                  key={m}
                  onClick={() => setAnomMult(m)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                    anomMult === m ? 'bg-rose-600 border-rose-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {m}배↑
                </button>
              ))}
              <span className="w-px h-4 bg-slate-700 mx-1" />
              <span className="text-[11px] font-black text-slate-500 mr-1">외인+기관 순매수</span>
              {[0, 5, 20, 50].map((s) => (
                <button
                  key={s}
                  onClick={() => setAnomMinSmart(s)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                    anomMinSmart === s ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {s === 0 ? '전체' : `${s}억↑`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-bold text-slate-400">
              <span>기준일 <b className="text-[var(--theme-text)]">{anomData.asOfDate || '-'}</b> · 포착 <b className="text-rose-400">{anomData.totalMatched || 0}</b>종목</span>
              <button onClick={() => loadAnomaly(anomMult, anomMinSmart)} className="p-1.5 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-400">
                <RefreshCw size={13} className={anomLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {anomLoading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={18} /> 이상수급 종목 레이더 스캔 중...</div>
          ) : (anomData.items || []).length === 0 ? (
            <div className="py-16 text-center text-xs font-bold text-slate-500 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl">
              조건에 맞는 종목이 없습니다. 배수 또는 최소 순매수 금액을 낮춰보세요.
            </div>
          ) : (
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs font-bold">
                  <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase">
                    <tr>
                      <SortTh label="종목" col="stockName" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} align="left" isText />
                      <SortTh label="업종" col="industryName" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} align="left" isText />
                      <SortTh label="20일 대비 배수" col="amtMult" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="당일 거래대금" col="tradeAmtBil" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="외인+기관(억)" col="smartBil" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="외인(억)" col="foreignBil" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="기관(억)" col="instBil" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="세력 비중" col="smartSharePct" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="종가" col="closePrice" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                      <SortTh label="당일등락" col="changeRate" sort={anomSort} onToggle={(k, t) => toggleSort(setAnomSort, k, t)} />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--theme-border)]/40">
                    {sortedAnomItems.map((row) => (
                      <tr key={row.stockCode} onClick={() => goStock(row.stockCode, row.stockName)} className="hover:bg-white/5 cursor-pointer">
                        <td className="px-3 py-2.5 text-left font-black text-[var(--theme-text)]">
                          <div className="flex items-center gap-1.5">
                            <span>{row.stockName}</span>
                            {row.isDualBuy && <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[9px] font-black">쌍끌이</span>}
                            <span className="text-[10px] text-slate-500 font-mono">{row.stockCode}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-left text-[11px] text-slate-400">{row.industryName}</td>
                        <td className="px-3 py-2.5">
                          <span className={classNames(
                            'px-2 py-0.5 rounded-full text-[10px] font-black font-mono border',
                            row.amtMult >= 5 ? 'bg-rose-500/20 border-rose-500/40 text-rose-300' : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                          )}>
                            {row.amtMult.toFixed(1)}x
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[var(--theme-text)]">
                          {Number(row.tradeAmtBil).toLocaleString()}억
                          <div className="text-[9px] text-slate-500">평 {Number(row.avgAmt20Bil).toLocaleString()}억</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-black text-rose-400">+{Number(row.smartBil).toLocaleString()}</td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.foreignBil >= 0 ? 'text-rose-300' : 'text-blue-400')}>
                          {row.foreignBil >= 0 ? '+' : ''}{Number(row.foreignBil).toLocaleString()}
                        </td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.instBil >= 0 ? 'text-amber-300' : 'text-cyan-400')}>
                          {row.instBil >= 0 ? '+' : ''}{Number(row.instBil).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-indigo-300">{row.smartSharePct}%</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--theme-text)]">{Number(row.closePrice).toLocaleString()}</td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.changeRate >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                          {row.changeRate >= 0 ? '+' : ''}{row.changeRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 세력 평단(20일 VWAP) 근접 · 눌림목 발굴 */}
      {activeTab === 'vwap' && (
        <div className="space-y-4">
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-black text-slate-500 mr-1">평단 대비 괴리</span>
              {[
                { id: '-3,2', l: '-3% ~ +2% (핵심)' },
                { id: '-5,0', l: '-5% ~ 0% (언더)' },
                { id: '-2,3', l: '-2% ~ +3%' },
                { id: '0,5', l: '0% ~ +5% (돌파)' },
              ].map((r) => (
                <button
                  key={r.id}
                  onClick={() => setVwapRange(r.id)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                    vwapRange === r.id ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {r.l}
                </button>
              ))}
              <span className="w-px h-4 bg-slate-700 mx-1" />
              <span className="text-[11px] font-black text-slate-500 mr-1">20일 순매수</span>
              {[5, 10, 30, 100].map((s) => (
                <button
                  key={s}
                  onClick={() => setVwapMinSmart(s)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                    vwapMinSmart === s ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {s}억↑
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-bold text-slate-400">
              <span>{vwapData.startDate || '-'} ~ <b className="text-[var(--theme-text)]">{vwapData.asOfDate || '-'}</b> · <b className="text-emerald-400">{vwapData.totalMatched || 0}</b>종목</span>
              <button onClick={() => loadVwap(vwapRange, vwapMinSmart)} className="p-1.5 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-400">
                <RefreshCw size={13} className={vwapLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          <div className="text-[11px] font-bold text-slate-400 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2">
            최근 20거래일 중 외인+기관 순매수일(3일↑) 가중 평균 단가(VWAP) 대비 현재가가 설정 구간에 있는 종목을 <b>20일 순매수 금액순</b>으로 정렬했습니다.
          </div>

          {vwapLoading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={18} /> 2,000종목 세력 평단 계산 중...</div>
          ) : (
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs font-bold">
                  <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase">
                    <tr>
                      <SortTh label="종목" col="stockName" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} align="left" isText />
                      <SortTh label="업종" col="industryName" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} align="left" isText />
                      <SortTh label="현재가" col="closePrice" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="20일 세력평단" col="vwap20" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="평단 괴리" col="gapPct" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="20일 합산(억)" col="netSmartBil" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="외인(억)" col="foreignBil" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="기관(억)" col="instBil" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="매집일수" col="posDays" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                      <SortTh label="당일등락" col="changeRate" sort={vwapSort} onToggle={(k, t) => toggleSort(setVwapSort, k, t)} />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--theme-border)]/40">
                    {sortedVwapItems.map((row) => (
                      <tr key={row.stockCode} onClick={() => goStock(row.stockCode, row.stockName)} className="hover:bg-white/5 cursor-pointer">
                        <td className="px-3 py-2.5 text-left font-black text-[var(--theme-text)]">
                          {row.stockName} <span className="text-[10px] text-slate-500 font-mono">{row.stockCode}</span>
                        </td>
                        <td className="px-3 py-2.5 text-left text-[11px] text-slate-400">{row.industryName}</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--theme-text)]">{Number(row.closePrice).toLocaleString()}</td>
                        <td className="px-3 py-2.5 font-mono text-emerald-300">{Number(row.vwap20).toLocaleString()}</td>
                        <td className="px-3 py-2.5">
                          <span className={classNames(
                            'px-2 py-0.5 rounded-full text-[10px] font-black font-mono border',
                            row.gapPct <= 0 ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300' : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                          )}>
                            {row.gapPct >= 0 ? '+' : ''}{row.gapPct}%
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-black text-rose-400">+{Number(row.netSmartBil).toLocaleString()}</td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.foreignBil >= 0 ? 'text-rose-300' : 'text-blue-400')}>
                          {row.foreignBil >= 0 ? '+' : ''}{Number(row.foreignBil).toLocaleString()}
                        </td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.instBil >= 0 ? 'text-amber-300' : 'text-cyan-400')}>
                          {row.instBil >= 0 ? '+' : ''}{Number(row.instBil).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-300">{row.posDays}일</td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.changeRate >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                          {row.changeRate >= 0 ? '+' : ''}{row.changeRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: 쌍끌이 vs 개인 쏠림 역발상 */}
      {activeTab === 'divergence' && (
        <div className="space-y-4">
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-400">
              분석 구간: <span className="text-[var(--theme-text)] font-black">{divData.startDate || '-'} ~ {divData.endDate || '-'}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 5, 10, 20].map((d) => (
                <button
                  key={d}
                  onClick={() => setDivDays(d)}
                  className={classNames(
                    'px-3 py-1 rounded-lg text-[11px] font-black border',
                    divDays === d ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {d === 1 ? '당일' : `${d}거래일`}
                </button>
              ))}
              <button onClick={() => loadDivergence(divDays)} className="p-1.5 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-400">
                <RefreshCw size={13} className={divLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {divLoading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={18} /> 수급 괴리 비교 분석 중...</div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {/* 좌측: 외인+기관 쌍끌이 (개인 매도) */}
              <div className="bg-[var(--theme-header)] border border-rose-500/30 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 bg-rose-500/10 border-b border-rose-500/20 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="text-rose-400" size={16} />
                    <span className="text-xs font-black text-rose-300">외인+기관 쌍끌이 TOP 20 (개인 매도)</span>
                  </div>
                  <span className="text-[10px] font-bold text-rose-300/70">매집 우위</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs font-bold">
                    <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px]">
                      <tr>
                        <th className="px-3 py-2 text-left">종목</th>
                        <th className="px-2 py-2">합산(억)</th>
                        <th className="px-2 py-2">외인</th>
                        <th className="px-2 py-2">기관</th>
                        <th className="px-2 py-2">개인</th>
                        <th className="px-3 py-2">수익</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--theme-border)]/40">
                      {(divData.dualBuy || []).map((row) => (
                        <tr key={row.stockCode} onClick={() => goStock(row.stockCode, row.stockName)} className="hover:bg-white/5 cursor-pointer">
                          <td className="px-3 py-2 text-left font-black text-[var(--theme-text)]">
                            {row.stockName}
                            <div className="text-[9px] text-slate-500 font-normal">{row.industryName}</div>
                          </td>
                          <td className="px-2 py-2 font-mono font-black text-rose-400">+{Number(row.smartBil).toLocaleString()}</td>
                          <td className="px-2 py-2 font-mono text-rose-300">+{Number(row.foreignBil).toLocaleString()}</td>
                          <td className="px-2 py-2 font-mono text-amber-300">+{Number(row.instBil).toLocaleString()}</td>
                          <td className="px-2 py-2 font-mono text-sky-400">{Number(row.indivBil).toLocaleString()}</td>
                          <td className={classNames('px-3 py-2 font-mono', row.retPct >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                            {row.retPct >= 0 ? '+' : ''}{row.retPct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 우측: 개인 쏠림 · 설거지 경보 (외인+기관 매도) */}
              <div className="bg-[var(--theme-header)] border border-sky-500/30 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 bg-sky-500/10 border-b border-sky-500/20 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="text-sky-400" size={16} />
                    <span className="text-xs font-black text-sky-300">개인 쏠림 TOP 20 (외인+기관 매도)</span>
                  </div>
                  <span className="text-[10px] font-bold text-amber-300">설거지 경보</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs font-bold">
                    <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px]">
                      <tr>
                        <th className="px-3 py-2 text-left">종목</th>
                        <th className="px-2 py-2">개인(억)</th>
                        <th className="px-2 py-2">합산(억)</th>
                        <th className="px-2 py-2">외인</th>
                        <th className="px-2 py-2">기관</th>
                        <th className="px-3 py-2">수익</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--theme-border)]/40">
                      {(divData.retailTrap || []).map((row) => (
                        <tr key={row.stockCode} onClick={() => goStock(row.stockCode, row.stockName)} className="hover:bg-white/5 cursor-pointer">
                          <td className="px-3 py-2 text-left font-black text-[var(--theme-text)]">
                            {row.stockName}
                            <div className="text-[9px] text-slate-500 font-normal">{row.industryName}</div>
                          </td>
                          <td className="px-2 py-2 font-mono font-black text-sky-400">+{Number(row.indivBil).toLocaleString()}</td>
                          <td className="px-2 py-2 font-mono text-blue-400">{Number(row.smartBil).toLocaleString()}</td>
                          <td className={classNames('px-2 py-2 font-mono', row.foreignBil >= 0 ? 'text-rose-300' : 'text-blue-400')}>
                            {row.foreignBil >= 0 ? '+' : ''}{Number(row.foreignBil).toLocaleString()}
                          </td>
                          <td className={classNames('px-2 py-2 font-mono', row.instBil >= 0 ? 'text-amber-300' : 'text-cyan-400')}>
                            {row.instBil >= 0 ? '+' : ''}{Number(row.instBil).toLocaleString()}
                          </td>
                          <td className={classNames('px-3 py-2 font-mono', row.retPct >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                            {row.retPct >= 0 ? '+' : ''}{row.retPct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: 업종 수급 로테이션 */}
      {activeTab === 'sector' && (
        <div className="space-y-4">
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-400">
              분석 구간: <span className="text-[var(--theme-text)] font-black">{sectorData.startDate || '-'} ~ {sectorData.endDate || '-'}</span> ({sectorData.totalIndustries || 0}개 업종)
            </div>
            <div className="flex items-center gap-1.5">
              {[5, 10, 20].map((d) => (
                <button
                  key={d}
                  onClick={() => setSectorDays(d)}
                  className={classNames(
                    'px-3 py-1 rounded-lg text-[11px] font-black border',
                    sectorDays === d ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {d}거래일
                </button>
              ))}
              <button onClick={() => loadSector(sectorDays)} className="p-1.5 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-400">
                <RefreshCw size={14} className={sectorLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {sectorLoading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={18} /> 업종 수급 집계 중...</div>
          ) : (
            <>
              <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
                <h3 className="text-xs font-black text-[var(--theme-text)] mb-3">외인+기관 합산 순매수 TOP 15 업종 (억원)</h3>
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sectorChartData} margin={{ top: 8, right: 12, left: 0, bottom: 28 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                      <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#94a3b8' }} angle={-25} textAnchor="end" interval={0} />
                      <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={58} tickFormatter={(v) => `${Number(v).toLocaleString()}억`} />
                      <Tooltip
                        contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }}
                        labelFormatter={(_, p) => p?.[0]?.payload?.fullName || ''}
                      />
                      <ReferenceLine y={0} stroke="#64748b" />
                      <Bar dataKey="smartBil" name="합산(억)" radius={[4, 4, 0, 0]}>
                        {sectorChartData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.smartBil >= 0 ? '#f43f5e' : '#38bdf8'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs font-bold">
                    <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase">
                      <tr>
                        <th className="px-3 py-2.5 text-left">업종 (종목수)</th>
                        <th className="px-3 py-2.5">합산(억)</th>
                        <th className="px-3 py-2.5">외인(억)</th>
                        <th className="px-3 py-2.5">기관(억)</th>
                        <th className="px-3 py-2.5">평균수익</th>
                        <th className="px-3 py-2.5">상승비율</th>
                        <th className="px-3 py-2.5 text-left">수급 주도주 TOP 3</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--theme-border)]/40">
                      {(sectorData.items || []).slice(0, 30).map((row) => (
                        <tr key={row.industryName} className="hover:bg-white/5">
                          <td className="px-3 py-2.5 text-left font-black text-[var(--theme-text)]">
                            {row.industryName} <span className="text-[10px] text-slate-500">({row.stockCount})</span>
                          </td>
                          <td className={classNames('px-3 py-2.5 font-black font-mono', row.smartBil >= 0 ? 'text-rose-400' : 'text-sky-400')}>
                            {row.smartBil >= 0 ? '+' : ''}{Number(row.smartBil).toLocaleString()}
                          </td>
                          <td className={classNames('px-3 py-2.5 font-mono', row.foreignBil >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                            {row.foreignBil >= 0 ? '+' : ''}{Number(row.foreignBil).toLocaleString()}
                          </td>
                          <td className={classNames('px-3 py-2.5 font-mono', row.instBil >= 0 ? 'text-amber-400' : 'text-cyan-400')}>
                            {row.instBil >= 0 ? '+' : ''}{Number(row.instBil).toLocaleString()}
                          </td>
                          <td className={classNames('px-3 py-2.5 font-mono', row.avgRetPct >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                            {row.avgRetPct >= 0 ? '+' : ''}{row.avgRetPct}%
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-300">{row.upRatioPct}%</td>
                          <td className="px-3 py-2.5 text-left">
                            <div className="flex flex-wrap gap-1">
                              {(row.leaders || []).map((ld) => (
                                <button
                                  key={ld.stockCode}
                                  onClick={() => goStock(ld.stockCode, ld.stockName)}
                                  className="px-2 py-0.5 rounded bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[10px] font-black text-indigo-300 hover:border-indigo-500 flex items-center gap-0.5"
                                >
                                  {ld.stockName} <ArrowUpRight size={10} />
                                </button>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: 연속 순매수 랭킹 */}
      {activeTab === 'streak' && (
        <div className="space-y-4">
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'foreign', l: '외국인 연속' },
                { id: 'inst', l: '기관 연속' },
                { id: 'dual', l: '외인·기관 쌍끌이' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setStreakType(t.id)}
                  className={classNames(
                    'px-3 py-1 rounded-lg text-[11px] font-black border',
                    streakType === t.id ? 'bg-rose-600 border-rose-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {t.l}
                </button>
              ))}
              <span className="w-px h-4 bg-slate-700 mx-1" />
              {[2, 3, 5, 7].map((d) => (
                <button
                  key={d}
                  onClick={() => setStreakMinDays(d)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                    streakMinDays === d ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {d}일↑
                </button>
              ))}
              <span className="w-px h-4 bg-slate-700 mx-1" />
              {[
                { id: 'amount', l: '누적금액순' },
                { id: 'streak', l: '연속일수순' },
              ].map((s) => (
                <button
                  key={s.id}
                  onClick={() => setStreakSort(s.id)}
                  className={classNames(
                    'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                    streakSort === s.id ? 'bg-amber-600 border-amber-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                  )}
                >
                  {s.l}
                </button>
              ))}
            </div>
            <div className="text-[11px] font-bold text-slate-400">
              기준일 <span className="text-[var(--theme-text)] font-black">{streakData.asOfDate || '-'}</span> · 포착 <span className="text-indigo-400 font-black">{streakData.totalMatched || 0}</span>종목
            </div>
          </div>

          {streakLoading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-slate-400 text-xs font-black"><Loader2 className="animate-spin" size={18} /> 연속 매집 종목 스캔 중...</div>
          ) : (
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs font-bold">
                  <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase">
                    <tr>
                      <th className="px-3 py-2.5 text-left">종목</th>
                      <th className="px-3 py-2.5 text-left">업종</th>
                      <th className="px-3 py-2.5">연속일수</th>
                      <th className="px-3 py-2.5">누적금액(억)</th>
                      <th className="px-3 py-2.5">종가</th>
                      <th className="px-3 py-2.5">당일등락</th>
                      <th className="px-3 py-2.5">기간수익</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--theme-border)]/40">
                    {(streakData.items || []).map((row) => (
                      <tr
                        key={row.stockCode}
                        onClick={() => goStock(row.stockCode, row.stockName)}
                        className="hover:bg-white/5 cursor-pointer"
                      >
                        <td className="px-3 py-2.5 text-left font-black text-[var(--theme-text)]">
                          {row.stockName} <span className="text-[10px] text-slate-500 font-mono">{row.stockCode}</span>
                        </td>
                        <td className="px-3 py-2.5 text-left text-[11px] text-slate-400">{row.industryName}</td>
                        <td className="px-3 py-2.5">
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[10px] font-black">{row.streakDays}거래일</span>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-black text-amber-400">+{Number(row.streakAmtBil).toLocaleString()}억</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--theme-text)]">{Number(row.closePrice).toLocaleString()}</td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.changeRate >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                          {row.changeRate >= 0 ? '+' : ''}{row.changeRate}%
                        </td>
                        <td className={classNames('px-3 py-2.5 font-mono', row.streakRetPct >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                          {row.streakRetPct >= 0 ? '+' : ''}{row.streakRetPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
