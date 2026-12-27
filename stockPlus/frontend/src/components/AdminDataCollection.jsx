import React, { useState, useEffect } from 'react';
import { Settings, Activity, Database, Clock, RefreshCw, AlertCircle, BarChart3, X, Terminal, List, Table, Filter, TrendingUp, Layers, Briefcase, Award, Brain, Shield, Zap, Lock, Scale } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { getAuthHeader } from '../api/stockApi';
import classNames from 'classnames';

const AdminDataCollection = () => {
    const [activeTab, setActiveTab] = useState('overview');
    const [aiMode, setAiMode] = useState('BALANCED');
    const [config, setConfig] = useState({ collect_interval: 180, ai_strategy_mode: 'BALANCED', collect_on_weekend: 'N', collect_on_holiday: 'Y' });
    const [aiWeights, setAiWeights] = useState({ lstm: 15, tcn: 10, patchtst: 25, xgb: 50 });
    const [weightsDirty, setWeightsDirty] = useState(false);
    const [weightMsg, setWeightMsg] = useState('');
    const [logs, setLogs] = useState([]);
    const [stats, setStats] = useState([]);
    const [selectedLog, setSelectedLog] = useState(null);

    const formatTimeCompact = (dateStr) => {
        if (!dateStr) return '-';
        try {
            const date = new Date(dateStr);
            if (isNaN(date)) return dateStr;
            const y = String(date.getFullYear()).slice(-2);
            const m = String(date.getMonth() + 1).padStart(2, '0');
            const d = String(date.getDate()).padStart(2, '0');
            const hh = String(date.getHours()).padStart(2, '0');
            const mm = String(date.getMinutes()).padStart(2, '0');
            return `${y}.${m}.${d} ${hh}:${mm}`;
        } catch (e) { return dateStr; }
    };

    const fetchData = async () => {
        try {
            const [configRes, logsRes, statsRes] = await Promise.all([
                fetch('/api/admin/collector/config', { headers: getAuthHeader() }),
                fetch('/api/admin/collector/logs', { headers: getAuthHeader() }),
                fetch('/api/admin/collector/stats/hourly', { headers: getAuthHeader() })
            ]);
            if (configRes.ok) {
                const conf = await configRes.json();
                // [v18.4 Fix] 서버 데이터(snake_case)를 명시적으로 상태에 저장
                setConfig({
                    ...conf,
                    collect_interval: conf.collect_interval,
                    ai_strategy_mode: conf.ai_strategy_mode,
                    collect_on_weekend: conf.collect_on_weekend || 'N',
                    collect_on_holiday: conf.collect_on_holiday || 'Y'
                });
                setAiMode(conf.ai_strategy_mode || 'BALANCED');
                if (!weightsDirty && conf.weight_lstm !== undefined) {
                    setAiWeights({
                        lstm: Math.round(Number(conf.weight_lstm ?? 0.15) * 100),
                        tcn: Math.round(Number(conf.weight_tcn ?? 0.10) * 100),
                        patchtst: Math.round(Number(conf.weight_patchtst ?? 0.25) * 100),
                        xgb: Math.round(Number(conf.weight_xgb ?? 0.50) * 100),
                    });
                }
            }
            if (logsRes.ok) setLogs(await logsRes.json());
            if (statsRes.ok) setStats(await statsRes.json());
        } catch (error) {}
    };

    useEffect(() => {
        fetchData();
        const interval = setInterval(fetchData, 10000);
        return () => clearInterval(interval);
    }, []);

    const handleIntervalChange = async (newVal) => {
        try {
            await fetch('/api/admin/collector/interval', {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ interval: newVal })
            });
            fetchData();
        } catch (e) {}
    };

    const handleStrategyChange = async (newMode) => {
        try {
            setAiMode(newMode);
            await fetch('/api/admin/collector/strategy', {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode: newMode })
            });
            fetchData();
        } catch (e) {}
    };

    const handleSaveWeights = async () => {
        const sum = Number(aiWeights.lstm) + Number(aiWeights.tcn) + Number(aiWeights.patchtst) + Number(aiWeights.xgb);
        if (Math.abs(sum - 100) > 0.1) {
            setWeightMsg(`합계가 ${sum}%입니다. 100%로 맞춰주세요.`);
            return;
        }
        try {
            const res = await fetch('/api/admin/collector/ai-weights', {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify(aiWeights)
            });
            if (res.ok) {
                setWeightsDirty(false);
                setWeightMsg('저장 완료! 다음 분석 사이클부터 즉시 반영됩니다.');
                fetchData();
            } else {
                const err = await res.json().catch(() => ({}));
                setWeightMsg(err.message || '저장에 실패했습니다.');
            }
        } catch (e) {
            setWeightMsg('통신 오류가 발생했습니다.');
        }
    };

    const handlePolicyChange = async (weekend, holiday) => {
        try {
            // [v18.4] UI 즉시 반영 (Optimistic Update)
            setConfig(prev => ({ ...prev, collect_on_weekend: weekend, collect_on_holiday: holiday }));
            
            const res = await fetch('/api/admin/collector/policy', {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ collectOnWeekend: weekend, collectOnHoliday: holiday })
            });
            
            if (res.ok) {
                // DB 반영 시간을 위해 500ms 후 최신 데이터 동기화
                setTimeout(fetchData, 500);
            }
        } catch (e) {
            console.error("Policy Change Error:", e);
            fetchData(); // 에러 시 원래 상태로 복구
        }
    };

    return (
        <div className="flex-1 bg-[var(--theme-bg)] transition-colors duration-500 p-4 lg:p-6 overflow-y-auto custom-scrollbar relative h-full flex flex-col font-sans">
            <header className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6">
                <div><h1 className="text-2xl font-black text-[var(--theme-text)] flex items-center gap-3 transition-colors"><Settings className="text-[var(--theme-point)]" size={24} /> 데이터 수집 관리</h1><p className="text-slate-500 text-sm mt-1 font-black transition-colors">시스템 통합 수집 제어 및 모니터링</p></div>
                <div className="flex bg-[var(--theme-header)] transition-colors duration-500 p-1 rounded-xl border border-[var(--theme-border)] transition-colors duration-500 self-stretch lg:self-auto shadow-lg overflow-x-auto no-scrollbar">
                    {[
                        { id: 'overview', name: '현황', icon: Activity }, 
                        { id: 'logs', name: '로그', icon: List }, 
                        { id: 'next-leaders', name: 'AI 전략', icon: Brain }
                    ].map(tab => (
                        <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={classNames("flex-1 lg:flex-none px-4 py-2 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-2 whitespace-nowrap", activeTab === tab.id ? "bg-[var(--theme-point)] text-white shadow-lg" : "text-slate-500 hover:text-[var(--theme-text)]")}>
                            <tab.icon size={14} /> {tab.name}
                        </button>
                    ))}
                </div>
            </header>

            {activeTab === 'overview' && (
                <div className="grid grid-cols-12 gap-6 animate-in fade-in slide-in-from-bottom-2 duration-300 transition-colors">
                    <div className="col-span-12 lg:col-span-8 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-2xl p-6 shadow-xl">
                        <div className="flex justify-between items-center mb-6 transition-colors"><h2 className="text-lg font-black text-[var(--theme-text)] flex items-center gap-2 transition-colors"><BarChart3 size={20} className="text-[var(--theme-point)]" /> 수집 현황</h2><div className="text-[10px] font-black bg-[var(--theme-bg)] text-slate-500 px-3 py-1.5 rounded-lg border border-[var(--theme-border)] transition-colors duration-500 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> ACTIVE</div></div>
                        <div className="h-64 transition-colors">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={[...stats].reverse()}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="var(--theme-border)" vertical={false} opacity={0.5} />
                                    <XAxis dataKey="hour" stroke="var(--theme-text)" fontSize={10} tick={{fill: 'var(--theme-text)', fontWeight: 'bold'}} tickFormatter={(val) => val.split(' ')[1] + '시'} />
                                    <YAxis stroke="var(--theme-text)" fontSize={10} tick={{fill: 'var(--theme-text)', fontWeight: 'bold'}} />
                                    <Tooltip contentStyle={{ backgroundColor: 'var(--theme-header)', border: '1px solid var(--theme-border)', borderRadius: '12px', color: 'var(--theme-text)' }} itemStyle={{ color: 'var(--theme-text)', fontWeight: 'bold' }} />
                                    <Bar dataKey="count" fill="var(--theme-point)" radius={[4, 4, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>
                    <div className="col-span-12 lg:col-span-4 space-y-6 transition-colors">
                        <div className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl p-6 shadow-xl">
                            <h3 className="text-[var(--theme-text)] font-black mb-4 flex items-center gap-2 transition-colors"><Clock className="text-[var(--theme-point)]" size={18}/> 수집 주기: {config.collect_interval}s</h3>
                            <div className="grid grid-cols-2 gap-2 transition-colors">
                                {[{v: 30, l: '30초'}, {v: 60, l: '1분'}, {v: 180, l: '3분'}, {v: 300, l: '5분'}, {v: 420, l: '7분'}, {v: 600, l: '10분'}].map(item => (
                                    <button key={item.v} onClick={() => handleIntervalChange(item.v)} className={classNames("py-3 rounded-xl text-[10px] font-black border transition-all", config.collect_interval === item.v ? "bg-[var(--theme-point)] text-white shadow-lg shadow-[var(--theme-point)]/20 border-transparent" : "bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-500 hover:text-[var(--theme-text)]")}>{item.l}</button>
                                ))}
                            </div>
                        </div>

                        {/* 가동 정책 설정 (v18.4) */}
                        <div className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl p-6 shadow-xl">
                            <h3 className="text-[var(--theme-text)] font-black mb-4 flex items-center gap-2 transition-colors"><Shield className="text-[var(--theme-point)]" size={18}/> 가동 정책</h3>
                            <div className="space-y-4">
                                <div className="flex justify-between items-center bg-[var(--theme-bg)]/50 p-3 rounded-xl border border-[var(--theme-border)] transition-colors duration-500">
                                    <span className="text-xs font-black text-slate-500 transition-colors">주말 수집 허용</span>
                                    <div className="flex bg-[var(--theme-header)] transition-colors duration-500 p-1 rounded-lg border border-[var(--theme-border)] transition-colors duration-500 shadow-inner">
                                        <button onClick={() => handlePolicyChange('Y', config.collect_on_holiday)} className={classNames("px-3 py-1 rounded text-[9px] font-black transition-all", config.collect_on_weekend === 'Y' ? "bg-[var(--theme-point)] text-white shadow-md" : "text-slate-500")}>YES</button>
                                        <button onClick={() => handlePolicyChange('N', config.collect_on_holiday)} className={classNames("px-3 py-1 rounded text-[9px] font-black transition-all", config.collect_on_weekend === 'N' ? "bg-rose-600 text-white shadow-md" : "text-slate-500")}>NO</button>
                                    </div>
                                </div>
                                <div className="flex justify-between items-center bg-[var(--theme-bg)]/50 p-3 rounded-xl border border-[var(--theme-border)] transition-colors duration-500">
                                    <span className="text-xs font-black text-slate-500 transition-colors">공휴일 수집 허용</span>
                                    <div className="flex bg-[var(--theme-header)] transition-colors duration-500 p-1 rounded-lg border border-[var(--theme-border)] transition-colors duration-500 shadow-inner">
                                        <button onClick={() => handlePolicyChange(config.collect_on_weekend, 'Y')} className={classNames("px-3 py-1 rounded text-[9px] font-black transition-all", config.collect_on_holiday === 'Y' ? "bg-[var(--theme-point)] text-white shadow-md" : "text-slate-500")}>YES</button>
                                        <button onClick={() => handlePolicyChange(config.collect_on_weekend, 'N')} className={classNames("px-3 py-1 rounded text-[9px] font-black transition-all", config.collect_on_holiday === 'N' ? "bg-rose-600 text-white shadow-md" : "text-slate-500")}>NO</button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl p-6 shadow-xl flex flex-col items-center justify-center text-center transition-colors">
                            <RefreshCw className="text-[var(--theme-point)] animate-spin-slow mb-3" size={32} />
                            <p className="text-[var(--theme-point)] font-mono text-xl font-black transition-colors">{new Date().toLocaleTimeString()}</p>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'logs' && (
                <div className="flex-1 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-2xl overflow-hidden flex flex-col animate-in fade-in duration-300 shadow-2xl transition-colors">
                    <div className="p-4 border-b border-[var(--theme-border)] bg-[var(--theme-header)] transition-colors duration-500 transition-colors"><h2 className="text-[var(--theme-text)] font-black flex items-center gap-2 transition-colors"><Terminal size={18} className="text-slate-500"/> 실시간 로그</h2></div>
                    <div className="overflow-auto custom-scrollbar flex-1 font-mono transition-colors"><table className="w-full text-left border-collapse transition-colors"><thead className="bg-[var(--theme-bg)] text-[9px] lg:text-xs text-slate-500 uppercase tracking-tighter sticky top-0 z-10 transition-colors"><tr><th className="px-2 lg:px-4 py-3 w-[95px] lg:w-[160px]">Time</th><th className="px-2 lg:px-4 py-3 w-[45px] lg:w-[80px] text-left">Lv</th><th className="px-2 lg:px-4 py-3">Message</th></tr></thead><tbody className="divide-y divide-[var(--theme-border)]/50 transition-colors">{logs.map((log, i) => (<tr key={i} onClick={() => setSelectedLog(log)} className="hover:bg-[var(--theme-point)]/5 cursor-pointer transition-colors active:bg-[var(--theme-bg)]"><td className="px-2 lg:px-4 py-3 text-[10px] lg:text-sm text-slate-500 font-bold whitespace-nowrap transition-colors">{formatTimeCompact(log.created_at || log.stat_hour)}</td><td className="px-2 lg:px-4 py-3 text-left transition-colors"><span className={classNames("px-1.5 py-0.5 rounded text-[8px] lg:text-[10px] font-black", log.log_level === 'ERROR' ? "bg-rose-500/20 text-rose-600" : "bg-indigo-500/20 text-indigo-600")}>{log.log_level === 'ERROR' ? 'ERR' : 'INF'}</span></td><td className="px-2 lg:px-4 py-3 text-[10px] lg:text-sm text-[var(--theme-text)] font-medium leading-snug break-all transition-colors">{log.message || `Processed cycle.`}</td></tr>))}</tbody></table></div>
                </div>
            )}

            {activeTab === 'next-leaders' && (
                <div className="flex-1 flex flex-col gap-6 animate-in slide-in-from-bottom-2 duration-300 transition-colors">
                    <div className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-3xl p-6 lg:p-10 shadow-2xl">
                        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 mb-10 transition-colors">
                            <div><h2 className="text-xl lg:text-2xl font-black text-[var(--theme-text)] flex items-center gap-3 uppercase tracking-tight transition-colors"><Brain className="text-[var(--theme-point)]" size={28} /> AI Analysis Strategy</h2><p className="text-slate-500 text-sm mt-1 font-black transition-colors">분석 민감도 및 모델 가중치 설정</p></div>
                            <div className="flex bg-[var(--theme-bg)] transition-colors duration-500 p-1.5 rounded-2xl border border-[var(--theme-border)] transition-colors duration-500 shadow-inner overflow-x-auto no-scrollbar">
                                <button onClick={() => handleStrategyChange('STABLE')} className={classNames("px-6 py-3 rounded-xl text-[10px] font-black transition-all flex items-center gap-2 whitespace-nowrap", aiMode === 'STABLE' ? "bg-[var(--theme-point)] text-white shadow-lg shadow-[var(--theme-point)]/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><Shield size={14} /> 안정형</button>
                                <button onClick={() => handleStrategyChange('BALANCED')} className={classNames("px-6 py-3 rounded-xl text-[10px] font-black transition-all flex items-center gap-2 whitespace-nowrap", aiMode === 'BALANCED' ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><Zap size={14} /> 기본형</button>
                                <button onClick={() => handleStrategyChange('NEUTRAL')} className={classNames("px-6 py-3 rounded-xl text-[10px] font-black transition-all flex items-center gap-2 whitespace-nowrap", aiMode === 'NEUTRAL' ? "bg-cyan-600 text-white shadow-lg shadow-cyan-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><Scale size={14} /> 중립형</button>
                                <button onClick={() => handleStrategyChange('AGGRESSIVE')} className={classNames("px-6 py-3 rounded-xl text-[10px] font-black transition-all flex items-center gap-2 whitespace-nowrap", aiMode === 'AGGRESSIVE' ? "bg-rose-600 text-white shadow-lg shadow-rose-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><TrendingUp size={14} /> 공격형</button>
                                <button onClick={() => handleStrategyChange('DEEP_AI')} className={classNames("px-6 py-3 rounded-xl text-[10px] font-black transition-all flex items-center gap-2 whitespace-nowrap", aiMode === 'DEEP_AI' ? "bg-violet-600 text-white shadow-lg shadow-violet-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><Brain size={14} /> AI 주도형</button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 transition-colors">
                            <div className={classNames("p-5 rounded-2xl border transition-all duration-500", aiMode === 'STABLE' ? "bg-indigo-600/10 border-indigo-500/50 shadow-xl" : "bg-[var(--theme-bg)] transition-colors duration-500/50 border-[var(--theme-border)] transition-colors duration-500 opacity-40 grayscale")}>
                                <div className="flex items-center gap-3 mb-4 transition-colors"><div className="p-2 bg-indigo-500/20 rounded-lg transition-colors"><Shield className="text-indigo-600" size={18} /></div><h3 className="text-[var(--theme-text)] font-black text-sm transition-colors">보수적 분석 (Stable)</h3></div>
                                <ul className="space-y-2.5 text-[11px] font-black text-slate-500 transition-colors">
                                    <li className="flex justify-between transition-colors"><span>가중치</span><span className="text-[var(--theme-text)] transition-colors">Q(0.50) : AI(0.30) : S(0.20)</span></li>
                                    <li className="pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 text-[10px] text-slate-500 italic font-bold leading-relaxed transition-colors">"확실한 패턴이 완성된 우량주 위주의 선별"</li>
                                </ul>
                            </div>
                            <div className={classNames("p-5 rounded-2xl border transition-all duration-500", aiMode === 'BALANCED' ? "bg-emerald-600/10 border-emerald-500/50 shadow-xl" : "bg-[var(--theme-bg)] transition-colors duration-500/50 border-[var(--theme-border)] transition-colors duration-500 opacity-40 grayscale")}>
                                <div className="flex items-center gap-3 mb-4 transition-colors"><div className="p-2 bg-emerald-500/20 rounded-lg transition-colors"><Zap className="text-emerald-600" size={18} /></div><h3 className="text-[var(--theme-text)] font-black text-sm transition-colors">균형 분석 (Balanced)</h3></div>
                                <ul className="space-y-2.5 text-[11px] font-black text-slate-500 transition-colors">
                                    <li className="flex justify-between transition-colors"><span>가중치</span><span className="text-[var(--theme-text)] transition-colors">Q(0.35) : AI(0.45) : S(0.20)</span></li>
                                    <li className="pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 text-[10px] text-slate-500 italic font-bold leading-relaxed transition-colors">"알고리즘과 AI의 조화로운 중단기 분석"</li>
                                </ul>
                            </div>
                            <div className={classNames("p-5 rounded-2xl border transition-all duration-500", aiMode === 'NEUTRAL' ? "bg-cyan-600/10 border-cyan-500/50 shadow-xl" : "bg-[var(--theme-bg)] transition-colors duration-500/50 border-[var(--theme-border)] transition-colors duration-500 opacity-40 grayscale")}>
                                <div className="flex items-center gap-3 mb-4 transition-colors"><div className="p-2 bg-cyan-500/20 rounded-lg transition-colors"><Scale className="text-cyan-600" size={18} /></div><h3 className="text-[var(--theme-text)] font-black text-sm transition-colors">중립형 (Neutral)</h3></div>
                                <ul className="space-y-2.5 text-[11px] font-black text-slate-500 transition-colors">
                                    <li className="flex justify-between transition-colors"><span>가중치</span><span className="text-[var(--theme-text)] transition-colors">Q(0.40) : AI(0.40) : S(0.20)</span></li>
                                    <li className="pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 text-[10px] text-slate-500 italic font-bold leading-relaxed transition-colors">"데이터의 완벽한 수평 균형"</li>
                                </ul>
                            </div>
                            <div className={classNames("p-5 rounded-2xl border transition-all duration-500", aiMode === 'AGGRESSIVE' ? "bg-rose-600/10 border-rose-500/50 shadow-xl" : "bg-[var(--theme-bg)] transition-colors duration-500/50 border-[var(--theme-border)] transition-colors duration-500 opacity-40 grayscale")}>
                                <div className="flex items-center gap-3 mb-4 transition-colors"><div className="p-2 bg-rose-500/20 rounded-lg transition-colors"><TrendingUp className="text-rose-600" size={18} /></div><h3 className="text-[var(--theme-text)] font-black text-sm transition-colors">기회 포착 (Aggressive)</h3></div>
                                <ul className="space-y-2.5 text-[11px] font-black text-slate-500 transition-colors">
                                    <li className="flex justify-between transition-colors"><span>가중치</span><span className="text-[var(--theme-text)] transition-colors">Q(0.30) : AI(0.50) : S(0.20)</span></li>
                                    <li className="pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 text-[10px] text-slate-500 italic font-bold leading-relaxed transition-colors">"미세한 수급 변화까지 감지하여 기회 극대화"</li>
                                </ul>
                            </div>
                            <div className={classNames("p-5 rounded-2xl border transition-all duration-500", aiMode === 'DEEP_AI' ? "bg-violet-600/10 border-violet-500/50 shadow-xl" : "bg-[var(--theme-bg)] transition-colors duration-500/50 border-[var(--theme-border)] transition-colors duration-500 opacity-40 grayscale")}>
                                <div className="flex items-center gap-3 mb-4 transition-colors"><div className="p-2 bg-violet-500/20 rounded-lg transition-colors"><Brain className="text-violet-500" size={18} /></div><h3 className="text-[var(--theme-text)] font-black text-sm transition-colors">AI 주도형 (Deep AI)</h3></div>
                                <ul className="space-y-2.5 text-[11px] font-black text-slate-500 transition-colors">
                                    <li className="flex justify-between transition-colors"><span>가중치</span><span className="text-[var(--theme-text)] transition-colors">Q(0.25) : AI(0.55) : S(0.20)</span></li>
                                    <li className="pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 text-[10px] text-slate-500 italic font-bold leading-relaxed transition-colors">"PatchTST·XGB·LSTM 딥러닝 예측력 중심 선별"</li>
                                </ul>
                            </div>
                        </div>
                        {/* AI 4대 모델 내부 가중치 직접 설정 */}
                        <div className="mt-8 p-6 bg-[var(--theme-bg)] rounded-2xl border border-[var(--theme-border)] shadow-inner space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div>
                                    <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-2">
                                        <Brain className="text-indigo-500" size={16} /> AI 4대 모델 내부 비중 (합계 100%)
                                    </h3>
                                    <p className="text-[11px] text-slate-500 font-bold mt-0.5">
                                        현재 합계: <span className={classNames((Number(aiWeights.lstm)+Number(aiWeights.tcn)+Number(aiWeights.patchtst)+Number(aiWeights.xgb)) === 100 ? "text-emerald-500" : "text-rose-500")}>
                                            {Number(aiWeights.lstm)+Number(aiWeights.tcn)+Number(aiWeights.patchtst)+Number(aiWeights.xgb)}%
                                        </span>
                                    </p>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    {[
                                        { l: '균형 (15/10/25/50)', w: { lstm: 15, tcn: 10, patchtst: 25, xgb: 50 } },
                                        { l: '분산형 (15/15/25/45)', w: { lstm: 15, tcn: 15, patchtst: 25, xgb: 45 } },
                                        { l: '시계열 균형 (15/15/30/40)', w: { lstm: 15, tcn: 15, patchtst: 30, xgb: 40 } },
                                        { l: 'XGB 집중 (10/10/15/65)', w: { lstm: 10, tcn: 10, patchtst: 15, xgb: 65 } },
                                        { l: '균등 (25/25/25/25)', w: { lstm: 25, tcn: 25, patchtst: 25, xgb: 25 } },
                                    ].map(p => (
                                        <button
                                            key={p.l}
                                            onClick={() => { setAiWeights(p.w); setWeightsDirty(true); setWeightMsg(''); }}
                                            className="px-2.5 py-1 rounded-lg bg-[var(--theme-header)] border border-[var(--theme-border)] text-[10px] font-black text-slate-400 hover:text-[var(--theme-text)]"
                                        >
                                            {p.l}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                                {[
                                    { k: 'lstm', l: 'LSTM (L)', c: 'text-indigo-400' },
                                    { k: 'tcn', l: 'TCN (T)', c: 'text-rose-400' },
                                    { k: 'patchtst', l: 'PatchTST (P)', c: 'text-violet-400' },
                                    { k: 'xgb', l: 'XGBoost (X)', c: 'text-cyan-400' },
                                ].map(m => (
                                    <div key={m.k} className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-3 flex flex-col gap-1.5">
                                        <div className="flex justify-between items-center text-[11px] font-black">
                                            <span className={m.c}>{m.l}</span>
                                            <span className="font-mono text-[var(--theme-text)]">{aiWeights[m.k]}%</span>
                                        </div>
                                        <input
                                            type="number"
                                            min="0"
                                            max="100"
                                            value={aiWeights[m.k]}
                                            onChange={(e) => {
                                                const v = Math.max(0, Math.min(100, Number(e.target.value || 0)));
                                                setAiWeights(prev => ({ ...prev, [m.k]: v }));
                                                setWeightsDirty(true);
                                                setWeightMsg('');
                                            }}
                                            className="w-full bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-lg px-2.5 py-1.5 text-xs font-mono font-black text-[var(--theme-text)] outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                ))}
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <span className="text-[11px] font-bold text-indigo-400">{weightMsg}</span>
                                <button
                                    onClick={handleSaveWeights}
                                    disabled={(Number(aiWeights.lstm)+Number(aiWeights.tcn)+Number(aiWeights.patchtst)+Number(aiWeights.xgb)) !== 100}
                                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-black transition-all"
                                >
                                    4대 모델 비중 저장
                                </button>
                            </div>
                        </div>
                        <div className="mt-6 p-6 bg-[var(--theme-bg)] transition-colors duration-500 rounded-2xl border border-[var(--theme-border)] transition-colors duration-500 flex items-start gap-4 transition-colors shadow-inner"><AlertCircle className="text-amber-600 shrink-0 mt-1" size={20} /><div><h4 className="text-amber-600 font-black text-xs uppercase tracking-widest mb-1 transition-colors">Notice</h4><p className="text-[var(--theme-text)] opacity-70 text-[11px] font-black leading-relaxed transition-colors">전략 변경 시 다음 분석 사이클부터 즉시 반영됩니다. (실제 KIS 자동매매 신규 매수 기준은 모드와 무관하게 65점↑ 고정)</p></div></div>
                    </div>
                </div>
            )}

            {selectedLog && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 transition-colors">
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setSelectedLog(null)}></div>
                    <div className="relative w-full max-w-lg bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col transition-colors">
                        <div className="p-4 border-b border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] transition-colors duration-500 flex justify-between items-center text-[var(--theme-text)] transition-colors">
                            <h3 className="font-black text-sm transition-colors">Log Detail View</h3>
                            <button onClick={() => setSelectedLog(null)} className="p-1 hover:bg-[var(--theme-bg)] rounded-full transition-colors"><X size={18}/></button>
                        </div>
                        <div className="p-6 bg-[var(--theme-bg)] transition-colors duration-500 font-mono text-[11px] text-[var(--theme-text)] opacity-90 overflow-y-auto max-h-[50vh] leading-relaxed whitespace-pre-wrap transition-colors">
                            {selectedLog.message || `No message content.`}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AdminDataCollection;
