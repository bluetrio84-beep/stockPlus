import React, { useEffect, useState } from 'react';
import { getAuthHeader } from '../api/stockApi';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, Legend
} from 'recharts';
import { Scale, Loader2 } from 'lucide-react';
import classNames from 'classnames';

export default function RecoVsActualPanel() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState({ reco: {}, actual: {}, daily: [], verdict: '' });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/admin/intelligence/reco-vs-actual?days=${days}`, { headers: getAuthHeader() })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (alive && json) setData(json); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [days]);

  const reco = data.reco || {};
  const actual = data.actual || {};

  return (
    <section className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 shadow-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm sm:text-base font-black text-[var(--theme-text)] flex items-center gap-2">
            <Scale size={18} className="text-indigo-400" /> AI 추천 자체 성적 vs KIS 모의계좌 실체결 대조
          </h2>
          <p className="text-[11px] font-bold text-indigo-300 mt-0.5">{data.verdict || '데이터 조회 중...'}</p>
        </div>
        <div className="flex gap-1.5">
          {[7, 14, 30, 60].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={classNames(
                'px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all',
                days === d ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
              )}
            >
              최근 {d}일
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-xs font-black">
          <Loader2 className="animate-spin" size={16} /> 성적표 대조 중...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[var(--theme-bg)] border border-indigo-500/30 rounded-xl p-4 space-y-2">
              <div className="text-[11px] font-black text-indigo-400 uppercase">Next-Leaders 추천 자체 성과 (T+3 확정 종가)</div>
              <div className="grid grid-cols-3 gap-3 pt-1">
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">검증 건수</div>
                  <div className="text-lg font-black font-mono text-[var(--theme-text)]">{reco.count || 0}건</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">승률</div>
                  <div className="text-lg font-black font-mono text-emerald-400">{reco.hitRate || 0}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">평균 수익률</div>
                  <div className={classNames('text-lg font-black font-mono', (reco.avgRet || 0) >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                    {(reco.avgRet || 0) >= 0 ? '+' : ''}{reco.avgRet || 0}%
                  </div>
                </div>
              </div>
              <div className="text-[11px] font-bold text-slate-400 pt-2 border-t border-[var(--theme-border)]/50">
                65점↑ 실전 후보: <span className="text-[var(--theme-text)] font-black">{reco.count65 || 0}건</span> · 승률 <span className="text-emerald-400 font-black">{reco.hitRate65 || 0}%</span> · 평균 <span className={classNames('font-black', (reco.avgRet65 || 0) >= 0 ? 'text-rose-400' : 'text-blue-400')}>{(reco.avgRet65 || 0) >= 0 ? '+' : ''}{reco.avgRet65 || 0}%</span>
              </div>
            </div>

            <div className="bg-[var(--theme-bg)] border border-emerald-500/30 rounded-xl p-4 space-y-2">
              <div className="text-[11px] font-black text-emerald-400 uppercase">KIS 모의계좌 실체결 성과 (매도 완료)</div>
              <div className="grid grid-cols-3 gap-3 pt-1">
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">매도 건수</div>
                  <div className="text-lg font-black font-mono text-[var(--theme-text)]">{actual.sellCount || 0}건</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">실체결 승률</div>
                  <div className="text-lg font-black font-mono text-emerald-400">{actual.hitRate || 0}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-bold">평균 수익률</div>
                  <div className={classNames('text-lg font-black font-mono', (actual.avgRet || 0) >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                    {(actual.avgRet || 0) >= 0 ? '+' : ''}{actual.avgRet || 0}%
                  </div>
                </div>
              </div>
              <div className="text-[11px] font-bold text-slate-400 pt-2 border-t border-[var(--theme-border)]/50">
                실현 손익: <span className={classNames('font-black font-mono', (actual.totalPnl || 0) >= 0 ? 'text-rose-400' : 'text-blue-400')}>
                  {(actual.totalPnl || 0) >= 0 ? '+' : ''}{Number(actual.totalPnl || 0).toLocaleString()}원
                </span> · 수수료/세금 {Number(actual.totalFee || 0).toLocaleString()}원
                {Number(actual.pendingSellCount || 0) > 0 && (
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px]">
                    체결대기 제외 {actual.pendingSellCount}건
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.daily || []} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={46} unit="%" />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine y={0} stroke="#64748b" />
                <Bar dataKey="recoAvgRet" name="AI 추천 평균(%)" fill="#6366f1" radius={[3, 3, 0, 0]} />
                <Bar dataKey="actualAvgRet" name="KIS 실체결 평균(%)" fill="#10b981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  );
}
