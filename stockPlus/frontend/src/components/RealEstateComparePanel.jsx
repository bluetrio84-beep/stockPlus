import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ReferenceLine
} from 'recharts';
import { GitCompare, Plus, X, Loader2 } from 'lucide-react';
import { fetchRealEstateHistory, fetchRealEstateMomentum } from '../api/stockApi';

const COLORS = ['#f43f5e', '#38bdf8', '#fbbf24'];

export default function RealEstateComparePanel({ sourceType = 'KB' }) {
  const [regions, setRegions] = useState(['서울', '성남시 분당구']);
  const [allRegions, setAllRegions] = useState([]);
  const [input, setInput] = useState('');
  const [showDrop, setShowDrop] = useState(false);
  const [mode, setMode] = useState('weekly'); // 'weekly' | 'cum'
  const [histories, setHistories] = useState({});
  const [loading, setLoading] = useState(false);

  // DB 전체 지역 목록 동적 로드 (하드코딩 제거)
  useEffect(() => {
    let alive = true;
    fetchRealEstateMomentum(sourceType).then((rows) => {
      if (!alive || !Array.isArray(rows)) return;
      const names = [...new Set(rows.map((r) => r.region_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
      setAllRegions(names);
    }).catch(() => {});
    return () => { alive = false; };
  }, [sourceType]);

  const filteredCandidates = useMemo(() => {
    const kw = input.trim();
    return allRegions
      .filter((r) => !regions.includes(r))
      .filter((r) => !kw || r.includes(kw))
      .slice(0, 12);
  }, [allRegions, regions, input]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all(
      regions.map(async (reg) => {
        const rows = await fetchRealEstateHistory(reg, 'WEEKLY');
        return [reg, rows || []];
      })
    ).then((entries) => {
      if (!alive) return;
      const map = {};
      entries.forEach(([reg, rows]) => { map[reg] = rows; });
      setHistories(map);
      setLoading(false);
    }).catch(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, [regions]);

  const addRegion = (name) => {
    const clean = (name || '').trim();
    if (!clean || regions.includes(clean) || regions.length >= 3) return;
    setRegions((prev) => [...prev, clean]);
    setInput('');
  };

  const removeRegion = (name) => {
    if (regions.length <= 1) return;
    setRegions((prev) => prev.filter((r) => r !== name));
  };

  const { chartData, summaryRows } = useMemo(() => {
    const dateSet = new Set();
    const byRegionDate = {};

    regions.forEach((reg) => {
      byRegionDate[reg] = {};
      const rows = (histories[reg] || []).filter((r) => r.source_type === sourceType);
      rows.forEach((r) => {
        dateSet.add(r.base_date);
        byRegionDate[reg][r.base_date] = Number(r.fluctuation_rate ?? 0);
      });
    });

    const sortedDates = [...dateSet].sort().slice(-20);
    const cumAcc = {};
    regions.forEach((reg) => { cumAcc[reg] = 0; });

    const data = sortedDates.map((dt) => {
      const point = {
        date: dt,
        label: dt.length >= 10 ? dt.slice(5).replace('.', '/') : dt,
      };
      regions.forEach((reg) => {
        const v = byRegionDate[reg][dt];
        if (v !== undefined) {
          cumAcc[reg] = Number((cumAcc[reg] + v).toFixed(3));
          point[reg] = mode === 'cum' ? cumAcc[reg] : v;
        } else {
          point[reg] = mode === 'cum' ? cumAcc[reg] : null;
        }
      });
      return point;
    });

    const summary = regions.map((reg, idx) => {
      const vals = sortedDates.map((d) => byRegionDate[reg][d]).filter((v) => v !== undefined);
      const last = vals.length ? vals[vals.length - 1] : 0;
      const sum4 = vals.slice(-4).reduce((a, b) => a + b, 0);
      const sumAll = vals.reduce((a, b) => a + b, 0);
      return {
        region: reg,
        color: COLORS[idx % COLORS.length],
        last: last.toFixed(2),
        sum4: sum4.toFixed(2),
        sumAll: sumAll.toFixed(2),
        weeks: vals.length,
      };
    });

    return { chartData: data, summaryRows: summary };
  }, [histories, regions, sourceType, mode]);

  return (
    <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm sm:text-base font-black text-[var(--theme-text)] flex items-center gap-2">
            <GitCompare size={17} className="text-rose-400" /> 지역 간 동시 비교 분석기 (최대 3개)
          </h3>
          <p className="text-[11px] font-bold text-slate-500 mt-0.5">
            기준 기관: {sourceType === 'KB' ? 'KB부동산' : '한국부동산원(REB)'} · 최근 20주 매매 변동률 비교
          </p>
        </div>
        <div className="flex items-center bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)] self-start">
          <button
            onClick={() => setMode('weekly')}
            className={`px-2.5 py-1 rounded-md text-[10.5px] font-black transition-all ${mode === 'weekly' ? 'bg-rose-500 text-white' : 'text-slate-400'}`}
          >
            주간 변동률
          </button>
          <button
            onClick={() => setMode('cum')}
            className={`px-2.5 py-1 rounded-md text-[10.5px] font-black transition-all ${mode === 'cum' ? 'bg-rose-500 text-white' : 'text-slate-400'}`}
          >
            누적 변동률
          </button>
        </div>
      </div>

      {/* 선택된 비교 지역 칩 + 추가 입력 */}
      <div className="flex flex-wrap items-center gap-2">
        {regions.map((reg, idx) => (
          <span
            key={reg}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black border"
            style={{ borderColor: COLORS[idx % COLORS.length], color: COLORS[idx % COLORS.length], background: `${COLORS[idx % COLORS.length]}1A` }}
          >
            <span className="w-2 h-2 rounded-full" style={{ background: COLORS[idx % COLORS.length] }} />
            {reg}
            {regions.length > 1 && (
              <button onClick={() => removeRegion(reg)} className="hover:opacity-70"><X size={12} /></button>
            )}
          </span>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (regions.length >= 3) return;
            if (filteredCandidates.length > 0 && !allRegions.includes(input.trim())) {
              addRegion(filteredCandidates[0]);
            } else {
              addRegion(input);
            }
            setShowDrop(false);
          }}
          className="relative inline-flex items-center gap-1"
        >
          <input
            value={input}
            disabled={regions.length >= 3}
            onChange={(e) => { setInput(e.target.value); setShowDrop(true); }}
            onFocus={() => setShowDrop(true)}
            onBlur={() => setTimeout(() => setShowDrop(false), 180)}
            placeholder={regions.length >= 3 ? '최대 3개 (×로 삭제 후 추가)' : `지역 검색 (${allRegions.length || '...'}곳)`}
            className="bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-bold rounded-lg px-2.5 py-1 w-48 focus:outline-none focus:border-rose-500 disabled:opacity-50"
          />
          {showDrop && regions.length < 3 && filteredCandidates.length > 0 && (
            <div className="absolute left-0 top-full mt-1 w-56 max-h-56 overflow-y-auto bg-[#0f172a] border border-[#334155] rounded-xl shadow-2xl z-30">
              {filteredCandidates.map((r) => (
                <button
                  key={r}
                  type="button"
                  onMouseDown={() => { addRegion(r); setShowDrop(false); }}
                  className="w-full px-3 py-1.5 text-left text-xs font-bold text-slate-100 hover:bg-rose-500/20 border-b border-slate-800/70 last:border-b-0"
                >
                  {r}
                </button>
              ))}
            </div>
          )}
          <button
            type="submit"
            disabled={regions.length >= 3}
            className="p-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white disabled:opacity-40"
            title="비교 추가"
          >
            <Plus size={13} />
          </button>
        </form>
      </div>

      {/* 빠른 선택 칩 (검색어 기반 상위 8개, 전체 DB 연동) */}
      {regions.length < 3 && filteredCandidates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {filteredCandidates.slice(0, 8).map((r) => (
            <button
              key={r}
              onClick={() => addRegion(r)}
              className="px-2 py-0.5 rounded-md bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[10px] font-bold text-slate-400 hover:text-[var(--theme-text)] hover:border-rose-500/40"
            >
              + {r}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="h-56 flex items-center justify-center gap-2 text-slate-400 text-xs font-black">
          <Loader2 className="animate-spin" size={16} /> 비교 시계열 로딩 중...
        </div>
      ) : (
        <>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={12} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={46} unit="%" />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                {regions.map((reg, idx) => (
                  <Line
                    key={reg}
                    type="monotone"
                    dataKey={reg}
                    name={reg}
                    stroke={COLORS[idx % COLORS.length]}
                    strokeWidth={2.2}
                    dot={false}
                    connectNulls
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {summaryRows.map((s) => (
              <div key={s.region} className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl p-3 flex items-center justify-between">
                <div>
                  <div className="text-xs font-black flex items-center gap-1.5" style={{ color: s.color }}>
                    <span className="w-2 h-2 rounded-full" style={{ background: s.color }} /> {s.region}
                  </div>
                  <div className="text-[10px] font-bold text-slate-500 mt-0.5">{s.weeks}주 집계</div>
                </div>
                <div className="text-right text-[11px] font-black">
                  <div className="text-[var(--theme-text)]">최근 {Number(s.last) > 0 ? '+' : ''}{s.last}%</div>
                  <div className="text-slate-400">4주 {Number(s.sum4) > 0 ? '+' : ''}{s.sum4}% · 누적 {Number(s.sumAll) > 0 ? '+' : ''}{s.sumAll}%</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
