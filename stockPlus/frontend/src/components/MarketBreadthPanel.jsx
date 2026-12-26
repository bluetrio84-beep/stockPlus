import React, { useEffect, useState } from 'react';
import { getAuthHeader } from '../api/stockApi';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ReferenceLine
} from 'recharts';
import { Thermometer, Loader2 } from 'lucide-react';
import classNames from 'classnames';

export default function MarketBreadthPanel() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/admin/intelligence/market-breadth?days=${days}`, { headers: getAuthHeader() });
        if (res.ok && alive) setData(await res.json());
      } catch (e) {
        console.error('Market breadth fetch error:', e);
      } finally {
        if (alive) setLoading(false);
      }
    };
    load();
    return () => { alive = false; };
  }, [days]);

  const rows = data?.rows || [];
  const latest = data?.latest || {};

  const heatColor = (pct) => {
    if (pct >= 65) return 'bg-rose-600 text-white';
    if (pct >= 55) return 'bg-rose-500/80 text-white';
    if (pct >= 45) return 'bg-slate-600/70 text-slate-100';
    if (pct >= 35) return 'bg-blue-500/75 text-white';
    return 'bg-blue-700 text-white';
  };

  return (
    <section className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-3xl p-5 lg:p-6 shadow-xl flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base lg:text-lg font-black text-[var(--theme-text)] flex items-center gap-2">
            <Thermometer className="text-rose-500" size={20} /> {days}일 시장 체온계 · 수급 캘린더
          </h2>
          <p className="text-[11px] font-bold text-slate-500 mt-0.5">
            전 종목({latest.totalStocks || '-'}개) 일자별 상승비율(%) · 외인/기관 순매수 금액(억원) · 거래대금(조원)
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {[5, 15, 30, 60].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={classNames(
                'px-3 py-1 rounded-lg text-[11px] font-black border transition-all',
                days === d
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
              )}
            >
              {d}거래일
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-xs font-black">
          <Loader2 className="animate-spin" size={16} /> 시장 체온계 집계 중...
        </div>
      ) : rows.length === 0 ? (
        <div className="py-8 text-center text-slate-500 text-xs font-bold">표시할 거래일 데이터가 없습니다.</div>
      ) : (
        <>
          {/* 최신 거래일 KPI */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-2xl p-3">
              <div className="text-[10px] font-black text-slate-500">최신 상승비율 ({latest.label})</div>
              <div className={classNames('text-xl font-black mt-0.5', latest.upRatioPct >= 50 ? 'text-rose-500' : 'text-blue-500')}>
                {latest.upRatioPct}%
              </div>
              <div className="text-[10px] font-bold text-slate-500">상승 {latest.upCount} / 하락 {latest.downCount}</div>
            </div>
            <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-2xl p-3">
              <div className="text-[10px] font-black text-slate-500">외국인 순매수</div>
              <div className={classNames('text-xl font-black mt-0.5', latest.foreignAmtBil >= 0 ? 'text-rose-500' : 'text-blue-500')}>
                {latest.foreignAmtBil >= 0 ? '+' : ''}{Number(latest.foreignAmtBil || 0).toLocaleString()}억
              </div>
            </div>
            <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-2xl p-3">
              <div className="text-[10px] font-black text-slate-500">기관 순매수</div>
              <div className={classNames('text-xl font-black mt-0.5', latest.instAmtBil >= 0 ? 'text-amber-500' : 'text-cyan-500')}>
                {latest.instAmtBil >= 0 ? '+' : ''}{Number(latest.instAmtBil || 0).toLocaleString()}억
              </div>
            </div>
            <div className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-2xl p-3">
              <div className="text-[10px] font-black text-slate-500">유니버스 거래대금</div>
              <div className="text-xl font-black text-[var(--theme-text)] mt-0.5">{Number(latest.tradeAmtTril || 0).toFixed(2)}조</div>
            </div>
          </div>

          {/* 히트맵 타일 캘린더 */}
          <div>
            <div className="text-[10px] font-black text-slate-500 uppercase mb-2">일자별 상승 체온 히트맵</div>
            <div className={classNames('grid gap-1.5', days === 5 ? 'grid-cols-5' : 'grid-cols-5 sm:grid-cols-10 lg:grid-cols-15')}>
              {rows.map((r) => (
                <div
                  key={r.bsopDate}
                  title={`${r.bsopDate} | 상승 ${r.upRatioPct}% (${r.upCount}/${r.totalStocks}) | 외인 ${r.foreignAmtBil}억 | 기관 ${r.instAmtBil}억`}
                  className={classNames('rounded-lg p-1.5 text-center transition-transform hover:scale-105 cursor-default', heatColor(r.upRatioPct))}
                >
                  <div className="text-[9px] font-bold opacity-85">{r.label}</div>
                  <div className="text-[11px] font-black leading-tight">{r.upRatioPct}%</div>
                </div>
              ))}
            </div>
          </div>

          {/* 복합 차트: 외인/기관 순매수(억원) + 상승비율(%) */}
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={10} />
                <YAxis yAxisId="amt" tick={{ fontSize: 10, fill: '#94a3b8' }} width={56} tickFormatter={(v) => `${Number(v).toLocaleString()}억`} />
                <YAxis yAxisId="pct" orientation="right" domain={[0, 100]} tick={{ fontSize: 10, fill: '#fb7185' }} width={38} unit="%" />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine yAxisId="amt" y={0} stroke="#475569" strokeDasharray="3 3" />
                <ReferenceLine yAxisId="pct" y={50} stroke="#fb7185" strokeDasharray="3 3" strokeOpacity={0.4} />
                <Bar yAxisId="amt" dataKey="foreignAmtBil" name="외인(억)" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                <Bar yAxisId="amt" dataKey="instAmtBil" name="기관(억)" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                <Line yAxisId="pct" type="monotone" dataKey="upRatioPct" name="상승비율(%)" stroke="#f8fafc" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  );
}
