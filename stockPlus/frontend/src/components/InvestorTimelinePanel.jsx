import React, { useEffect, useState } from 'react';
import { getAuthHeader } from '../api/stockApi';
import {
  ResponsiveContainer, ComposedChart, Line, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ReferenceLine
} from 'recharts';
import { Search, Loader2, ArrowUpRight, BarChart3, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import classNames from 'classnames';

const QUICK_STOCKS = [
  { code: '005930', name: '삼성전자' },
  { code: '000660', name: 'SK하이닉스' },
  { code: '035420', name: 'NAVER' },
  { code: '005380', name: '현대차' },
];

export default function InvestorTimelinePanel({ initialCode = '005930' }) {
  const navigate = useNavigate();
  const [codeInput, setCodeInput] = useState(!initialCode || initialCode === '005930' ? '삼성전자' : initialCode);
  const [selectedCode, setSelectedCode] = useState(initialCode || '005930');
  const [suggestions, setSuggestions] = useState([]);
  const [showSug, setShowSug] = useState(false);
  const [days, setDays] = useState(60);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialCode && initialCode !== selectedCode) {
      setCodeInput(initialCode);
      setSelectedCode(initialCode);
    }
  }, [initialCode]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/admin/intelligence/investor-timeline?code=${encodeURIComponent(selectedCode)}&days=${days}`,
          { headers: getAuthHeader() }
        );
        if (res.ok && alive) {
          const json = await res.json();
          setData(json);
          if (json?.stockName) setCodeInput(json.stockName);
        }
      } catch (e) {
        console.error('Investor timeline error:', e);
      } finally {
        if (alive) setLoading(false);
      }
    };
    load();
    return () => { alive = false; };
  }, [selectedCode, days]);

  useEffect(() => {
    const q = codeInput.trim();
    if (!q || !showSug) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/admin/intelligence/stock-search?q=${encodeURIComponent(q)}`,
          { headers: getAuthHeader() }
        );
        if (res.ok) setSuggestions(await res.json());
      } catch {
        setSuggestions([]);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [codeInput, showSug]);

  const selectSuggestion = (s) => {
    setCodeInput(s.stockName);
    setSelectedCode(s.stockCode);
    setShowSug(false);
    setSuggestions([]);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleaned = codeInput.trim();
    if (cleaned) {
      setShowSug(false);
      setSelectedCode(cleaned);
    }
  };

  const rows = data?.rows || [];
  const summary = data?.summary || {};
  const recentDesc = [...rows].reverse().slice(0, 30);

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar pb-8">
      {/* 컨트롤 바 */}
      <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <form onSubmit={handleSubmit} className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={15} />
            <input
              type="text"
              value={codeInput}
              onChange={(e) => { setCodeInput(e.target.value); setShowSug(true); }}
              onFocus={() => setShowSug(true)}
              onBlur={() => setTimeout(() => setShowSug(false), 180)}
              placeholder="종목명 또는 코드 (예: 삼성전자)"
              className="bg-[var(--theme-bg)] border border-[var(--theme-border)] text-[var(--theme-text)] text-xs font-black rounded-xl pl-9 pr-3 py-2 w-56 focus:outline-none focus:border-indigo-500"
            />
            {showSug && suggestions.length > 0 && (
              <div className="absolute left-0 top-full mt-1 w-64 bg-[#0f172a] border border-[#334155] rounded-xl shadow-2xl z-30 overflow-hidden">
                {suggestions.map((s) => (
                  <button
                    key={s.stockCode}
                    type="button"
                    onMouseDown={() => selectSuggestion(s)}
                    className="w-full px-3 py-2 text-left hover:bg-indigo-600/20 flex items-center justify-between text-xs border-b border-slate-800/70 last:border-b-0"
                  >
                    <span className="font-black text-slate-100">{s.stockName}</span>
                    <span className="font-mono text-[10px] text-slate-400">{s.stockCode}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="submit"
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black rounded-xl transition-all"
          >
            조회
          </button>
          <div className="flex items-center gap-1.5 flex-wrap">
            {QUICK_STOCKS.map((q) => (
              <button
                key={q.code}
                type="button"
                onClick={() => { setCodeInput(q.code); setSelectedCode(q.code); }}
                className={classNames(
                  'px-2.5 py-1.5 rounded-lg text-[11px] font-black border transition-all',
                  selectedCode === q.code
                    ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-400'
                    : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
                )}
              >
                {q.name}
              </button>
            ))}
          </div>
        </form>

        <div className="flex items-center gap-2">
          {[30, 60, 120].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={classNames(
                'px-3 py-1.5 rounded-lg text-[11px] font-black border transition-all',
                days === d
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400 hover:text-[var(--theme-text)]'
              )}
            >
              {d}일
            </button>
          ))}
          {data?.stockCode && (
            <button
              onClick={() => navigate(`/stock/${data.stockCode}`, { state: { fromLabel: '스마트머니' } })}
              className="px-3 py-1.5 rounded-lg text-[11px] font-black bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 hover:bg-emerald-600/30 flex items-center gap-1"
            >
              차트 <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-slate-400 gap-2 text-sm font-black">
          <Loader2 className="animate-spin" size={20} /> 수급 타임라인 로딩 중...
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-12 text-center text-slate-500 text-sm font-bold">
          해당 종목코드({selectedCode})의 확정 수급 데이터가 없습니다. (6자리 종목코드로 조회해주세요)
        </div>
      ) : (
        <>
          {/* 요약 KPI */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
              <div className="text-[10px] font-black text-slate-500 uppercase">종목 / 최근 종가</div>
              <div className="text-base font-black text-[var(--theme-text)] mt-1">{data.stockName} <span className="text-xs text-slate-500">{data.stockCode}</span></div>
              <div className="text-xs font-bold text-slate-400 mt-0.5">{Number(summary.lastClose || 0).toLocaleString()}원 ({summary.lastDate})</div>
            </div>
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
              <div className="text-[10px] font-black text-slate-500 uppercase">{days}일 외국인 누적 금액</div>
              <div className={classNames('text-lg font-black mt-1', Number(summary.totalForeignAmtBil) >= 0 ? 'text-rose-500' : 'text-blue-500')}>
                {Number(summary.totalForeignAmtBil) >= 0 ? '+' : ''}{Number(summary.totalForeignAmtBil || 0).toLocaleString()}억
              </div>
              <div className="text-[11px] font-bold text-slate-500">{Number(summary.cumForeignQty || 0).toLocaleString()}주</div>
            </div>
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
              <div className="text-[10px] font-black text-slate-500 uppercase">{days}일 기관 누적 금액</div>
              <div className={classNames('text-lg font-black mt-1', Number(summary.totalInstAmtBil) >= 0 ? 'text-amber-500' : 'text-cyan-500')}>
                {Number(summary.totalInstAmtBil) >= 0 ? '+' : ''}{Number(summary.totalInstAmtBil || 0).toLocaleString()}억
              </div>
              <div className="text-[11px] font-bold text-slate-500">{Number(summary.cumInstQty || 0).toLocaleString()}주</div>
            </div>
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
              <div className="text-[10px] font-black text-slate-500 uppercase">공매도 데이터</div>
              <div className="text-lg font-black text-[var(--theme-text)] mt-1">
                {data.hasShort ? `${rows.filter(r => r.totalShortRatio != null).slice(-1)[0]?.totalShortRatio ?? '-'}%` : '미대상'}
              </div>
              <div className="text-[11px] font-bold text-slate-500">누적 공매도 비중 ({summary.rowCount}거래일)</div>
            </div>
          </div>

          {/* 주가 + 외인/기관/개인 누적 순매수 차트 */}
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
            <h3 className="text-xs font-black text-[var(--theme-text)] flex items-center gap-2 mb-3">
              <BarChart3 size={15} className="text-indigo-500" /> 주가 &amp; 외인·기관·개인 누적 순매수량 ({days}거래일)
            </h3>
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={16} />
                  <YAxis yAxisId="price" orientation="left" domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#e2e8f0' }} width={58} tickFormatter={(v) => Number(v).toLocaleString()} />
                  <YAxis yAxisId="qty" orientation="right" tick={{ fontSize: 10, fill: '#94a3b8' }} width={60} tickFormatter={(v) => Math.abs(v) >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}K` : v} />
                  <Tooltip
                    contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }}
                    formatter={(val, name) => [Number(val).toLocaleString(), name]}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <ReferenceLine yAxisId="qty" y={0} stroke="#475569" strokeDasharray="4 4" />
                  <Line yAxisId="price" type="monotone" dataKey="closePrice" name="종가(원)" stroke="#f8fafc" strokeWidth={2} dot={false} />
                  <Line yAxisId="qty" type="monotone" dataKey="cumForeign" name="외인 누적(주)" stroke="#f43f5e" strokeWidth={1.8} dot={false} />
                  <Line yAxisId="qty" type="monotone" dataKey="cumInstitution" name="기관 누적(주)" stroke="#f59e0b" strokeWidth={1.8} dot={false} />
                  <Line yAxisId="qty" type="monotone" dataKey="cumIndividual" name="개인 누적(주)" stroke="#38bdf8" strokeWidth={1.3} dot={false} strokeDasharray="3 3" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 공매도 추이 차트 (데이터 있는 종목만) */}
          {data.hasShort && (
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4">
              <h3 className="text-xs font-black text-[var(--theme-text)] flex items-center gap-2 mb-3">
                <ShieldAlert size={15} className="text-cyan-500" /> 공매도 비중 · 평단가 추이
              </h3>
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={rows.filter(r => r.totalShortRatio != null)} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={14} />
                    <YAxis yAxisId="ratio" tick={{ fontSize: 10, fill: '#22d3ee' }} width={42} unit="%" />
                    <YAxis yAxisId="p" orientation="right" domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#94a3b8' }} width={56} tickFormatter={(v) => Number(v).toLocaleString()} />
                    <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 11, color: '#f8fafc' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="ratio" dataKey="shortRatio" name="당일 비중(%)" fill="#06b6d4" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="ratio" type="monotone" dataKey="totalShortRatio" name="누적 비중(%)" stroke="#a855f7" strokeWidth={2} dot={false} />
                    <Line yAxisId="p" type="monotone" dataKey="avgShortPrice" name="공매도 평단(원)" stroke="#fbbf24" strokeWidth={1.6} dot={false} strokeDasharray="3 3" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* 일자별 상세 표 (최근 30거래일) */}
          <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--theme-border)] text-xs font-black text-[var(--theme-text)]">
              일자별 확정 수급 내역 (최근 {recentDesc.length}거래일)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-[11px] font-bold">
                <thead className="bg-[var(--theme-bg)] text-slate-500 text-[10px] uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">일자</th>
                    <th className="px-3 py-2">종가</th>
                    <th className="px-3 py-2">등락</th>
                    <th className="px-3 py-2">외인(억)</th>
                    <th className="px-3 py-2">기관(억)</th>
                    <th className="px-3 py-2">개인(주)</th>
                    <th className="px-3 py-2">거래량</th>
                    {data.hasShort && <th className="px-3 py-2">공매도%</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--theme-border)]/40">
                  {recentDesc.map((r) => (
                    <tr key={r.bsopDate} className="hover:bg-[var(--theme-point)]/5">
                      <td className="px-3 py-2 text-left text-slate-400">{r.label}</td>
                      <td className="px-3 py-2 text-[var(--theme-text)]">{Number(r.closePrice).toLocaleString()}</td>
                      <td className={classNames('px-3 py-2', r.changeRate > 0 ? 'text-rose-500' : r.changeRate < 0 ? 'text-blue-500' : 'text-slate-400')}>
                        {r.changeRate > 0 ? '+' : ''}{r.changeRate.toFixed(2)}%
                      </td>
                      <td className={classNames('px-3 py-2', r.foreignAmtBil > 0 ? 'text-rose-500' : r.foreignAmtBil < 0 ? 'text-blue-500' : 'text-slate-400')}>
                        {r.foreignAmtBil > 0 ? '+' : ''}{r.foreignAmtBil.toFixed(1)}
                      </td>
                      <td className={classNames('px-3 py-2', r.instAmtBil > 0 ? 'text-amber-500' : r.instAmtBil < 0 ? 'text-cyan-500' : 'text-slate-400')}>
                        {r.instAmtBil > 0 ? '+' : ''}{r.instAmtBil.toFixed(1)}
                      </td>
                      <td className="px-3 py-2 text-slate-400">{Number(r.individualNetBuy).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-400">{Number(r.volume).toLocaleString()}</td>
                      {data.hasShort && <td className="px-3 py-2 text-cyan-400">{r.totalShortRatio != null ? `${r.totalShortRatio}%` : '-'}</td>}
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
