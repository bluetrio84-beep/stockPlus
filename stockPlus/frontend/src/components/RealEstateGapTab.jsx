import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, Cell
} from 'recharts';
import { Scale, Loader2, Search } from 'lucide-react';
import { fetchRealEstateMomentum } from '../api/stockApi';
import classNames from 'classnames';

export default function RealEstateGapTab() {
  const [kbList, setKbList] = useState([]);
  const [rebList, setRebList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState('METRO'); // 'ALL' | 'SEOUL' | 'METRO' | 'LOCAL'
  const [sortMode, setSortMode] = useState('kb_lead'); // 'kb_lead' | 'reb_lead' | 'abs_gap'
  const [search, setSearch] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      fetchRealEstateMomentum('KB'),
      fetchRealEstateMomentum('REB'),
    ]).then(([kb, reb]) => {
      if (!alive) return;
      setKbList(kb || []);
      setRebList(reb || []);
      setLoading(false);
    }).catch(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  const merged = useMemo(() => {
    const rebMap = {};
    rebList.forEach((r) => { rebMap[r.region_name] = r; });
    const out = [];
    kbList.forEach((k) => {
      const r = rebMap[k.region_name];
      if (!r) return;
      const kbRate = Number(k.latest_rate ?? 0);
      const rebRate = Number(r.latest_rate ?? 0);
      const kb4w = Number(k.cum_4w_rate ?? k.rate_4w ?? 0);
      const reb4w = Number(r.cum_4w_rate ?? r.rate_4w ?? 0);
      out.push({
        regionName: k.region_name,
        regionType: k.region_type,
        kbDate: k.latest_date,
        rebDate: r.latest_date,
        kbRate,
        rebRate,
        gap: Number((kbRate - rebRate).toFixed(3)),
        kb4w,
        reb4w,
        gap4w: Number((kb4w - reb4w).toFixed(3)),
      });
    });
    return out;
  }, [kbList, rebList]);

  const scoped = useMemo(() => {
    let list = merged;
    if (scope === 'SEOUL') list = merged.filter((x) => x.regionName.startsWith('서울 '));
    else if (scope === 'METRO') list = merged.filter((x) => x.regionType === '수도권');
    else if (scope === 'LOCAL') list = merged.filter((x) => x.regionType === '지방');
    const kw = search.trim();
    if (kw) list = list.filter((x) => x.regionName.includes(kw));
    return list;
  }, [merged, scope, search]);

  const sorted = useMemo(() => {
    const list = [...scoped];
    if (sortMode === 'kb_lead') list.sort((a, b) => b.gap - a.gap);
    else if (sortMode === 'reb_lead') list.sort((a, b) => a.gap - b.gap);
    else list.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
    return list;
  }, [scoped, sortMode]);

  const kpi = useMemo(() => {
    const kbUp = scoped.filter((x) => x.gap > 0).length;
    const rebUp = scoped.filter((x) => x.gap < 0).length;
    return {
      total: scoped.length,
      kbUp,
      rebUp,
      kbDate: kbList[0]?.latest_date || '-',
      rebDate: rebList[0]?.latest_date || '-',
    };
  }, [scoped, kbList, rebList]);

  const chartData = sorted.slice(0, 15).map((x) => ({
    name: x.regionName.replace(/^서울 /, '').replace(/^경기 /, '').replace(/^인천 /, ''),
    fullName: x.regionName,
    gap: x.gap,
  }));

  return (
    <div className="space-y-4">
      <div className="bg-gradient-to-r from-indigo-950/30 via-slate-900/20 to-transparent border border-indigo-500/30 rounded-2xl p-4 flex items-start gap-3">
        <div className="p-2.5 rounded-xl bg-indigo-500/20 border border-indigo-500/30 shrink-0">
          <Scale size={20} className="text-indigo-400" />
        </div>
        <div>
          <h3 className="text-sm font-black text-[var(--theme-text)]">KB부동산 vs 한국부동산원(REB) 괴리율 모니터</h3>
          <p className="text-xs font-bold text-slate-400 mt-1 leading-relaxed">
            민간 <span className="text-rose-400">호가 반영이 빠른 KB</span>와 <span className="text-sky-400">실거래 중심 REB</span>의 주간 변동률 차이(<code className="text-indigo-300">KB - REB</code>)입니다.
            괴리가 <span className="text-rose-400 font-black">양수(+)</span>로 크게 벌어지면 호가 선행 상승 신호로 해석합니다.
          </p>
        </div>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-3">
          <div className="text-[10px] font-black text-slate-500">KB 최신 기준일</div>
          <div className="text-lg font-black text-rose-400 mt-0.5">{kpi.kbDate}</div>
        </div>
        <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-3">
          <div className="text-[10px] font-black text-slate-500">REB 최신 기준일</div>
          <div className="text-lg font-black text-sky-400 mt-0.5">{kpi.rebDate}</div>
        </div>
        <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-3">
          <div className="text-[10px] font-black text-slate-500">KB 선행(호가↑) 지역</div>
          <div className="text-lg font-black text-rose-500 mt-0.5">{kpi.kbUp}개 <span className="text-xs text-slate-500">/ {kpi.total}</span></div>
        </div>
        <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-3">
          <div className="text-[10px] font-black text-slate-500">REB 선행(실거래↑) 지역</div>
          <div className="text-lg font-black text-sky-500 mt-0.5">{kpi.rebUp}개 <span className="text-xs text-slate-500">/ {kpi.total}</span></div>
        </div>
      </div>

      {/* 필터 바 */}
      <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'METRO', l: '수도권' },
            { id: 'SEOUL', l: '서울' },
            { id: 'LOCAL', l: '지방' },
            { id: 'ALL', l: '전체' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setScope(t.id)}
              className={classNames(
                'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                scope === t.id ? 'bg-rose-500 border-rose-500 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
              )}
            >
              {t.l}
            </button>
          ))}
          <span className="w-px h-4 bg-slate-700 mx-1 hidden sm:inline-block" />
          {[
            { id: 'kb_lead', l: 'KB 선행(+)' },
            { id: 'reb_lead', l: 'REB 선행(-)' },
            { id: 'abs_gap', l: '절대괴리 순' },
          ].map((m) => (
            <button
              key={m.id}
              onClick={() => setSortMode(m.id)}
              className={classNames(
                'px-2.5 py-1 rounded-lg text-[11px] font-black border',
                sortMode === m.id ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
              )}
            >
              {m.l}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-48">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="지역 검색..."
            className="w-full bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-lg pl-8 pr-3 py-1.5 text-xs font-bold text-[var(--theme-text)] focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-slate-400 text-xs font-black">
          <Loader2 className="animate-spin" size={18} /> KB·REB 괴리율 계산 중...
        </div>
      ) : (
        <>
          <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl p-4">
            <h4 className="text-xs font-black text-[var(--theme-text)] mb-3">TOP 15 지역별 기관 괴리율 (KB - REB, %p)</h4>
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 6, right: 12, left: 0, bottom: 28 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#94a3b8' }} angle={-28} textAnchor="end" interval={0} />
                  <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={46} unit="%p" />
                  <Tooltip
                    contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                  />
                  <ReferenceLine y={0} stroke="#64748b" />
                  <Bar dataKey="gap" name="괴리(KB-REB)" radius={[4, 4, 0, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.gap >= 0 ? '#f43f5e' : '#38bdf8'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-[var(--theme-card)] border border-[var(--theme-border)] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs font-bold">
                <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase">
                  <tr>
                    <th className="px-3 py-2.5 text-left">지역</th>
                    <th className="px-3 py-2.5">KB(%)</th>
                    <th className="px-3 py-2.5">REB(%)</th>
                    <th className="px-3 py-2.5">괴리(KB-REB)</th>
                    <th className="px-3 py-2.5">판정</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--theme-border)]/40">
                  {sorted.slice(0, 40).map((row) => (
                    <tr key={row.regionName} className="hover:bg-white/5">
                      <td className="px-3 py-2 text-left font-black text-[var(--theme-text)]">{row.regionName}</td>
                      <td className={classNames('px-3 py-2', row.kbRate > 0 ? 'text-rose-400' : row.kbRate < 0 ? 'text-blue-400' : 'text-slate-400')}>
                        {row.kbRate > 0 ? '+' : ''}{row.kbRate.toFixed(2)}%
                      </td>
                      <td className={classNames('px-3 py-2', row.rebRate > 0 ? 'text-rose-400' : row.rebRate < 0 ? 'text-blue-400' : 'text-slate-400')}>
                        {row.rebRate > 0 ? '+' : ''}{row.rebRate.toFixed(2)}%
                      </td>
                      <td className={classNames('px-3 py-2 font-black', row.gap > 0 ? 'text-rose-500' : row.gap < 0 ? 'text-sky-400' : 'text-slate-400')}>
                        {row.gap > 0 ? '+' : ''}{row.gap.toFixed(2)}%p
                      </td>
                      <td className="px-3 py-2">
                        <span className={classNames(
                          'px-2 py-0.5 rounded-full text-[10px] font-black border',
                          row.gap >= 0.05
                            ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                            : row.gap <= -0.05
                              ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                              : 'bg-slate-700/40 text-slate-400 border-slate-600/40'
                        )}>
                          {row.gap >= 0.05 ? 'KB 선행↑' : row.gap <= -0.05 ? 'REB 선행↑' : '동조화'}
                        </span>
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
  );
}
