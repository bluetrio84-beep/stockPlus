import React, { useState, useEffect, useCallback } from 'react';
import {
    ShieldAlert, Activity, Cpu, HardDrive, Terminal, RefreshCw, Zap, Database,
    Globe, Brain, X, Power, RotateCcw, Server, Trash2, Search
} from 'lucide-react';
import { getAuthHeader } from '../api/stockApi';
import classNames from 'classnames';

const GaugeChart = ({ value = 0, label, colorClass, icon: Icon, subValue }) => {
    const radius = 34;
    const circumference = 2 * Math.PI * radius;
    const clamped = Math.min(Math.max(Number(value) || 0, 0), 100);
    const offset = circumference - (clamped / 100) * circumference;

    return (
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-col items-center justify-center gap-2 shadow-lg text-center">
            <div className="relative w-20 h-20 flex items-center justify-center mx-auto">
                <svg className="w-full h-full transform -rotate-90">
                    <circle cx="40" cy="40" r={radius} fill="transparent" stroke="currentColor" strokeWidth="6" className="text-slate-800" />
                    <circle
                        cx="40" cy="40" r={radius} fill="transparent" stroke="currentColor" strokeWidth="6"
                        strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round"
                        className={classNames('transition-all duration-700', colorClass)}
                    />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <Icon size={15} className={classNames('mb-0.5', colorClass)} />
                    <span className="text-xs font-black text-[var(--theme-text)] tabular-nums">{Math.round(clamped)}%</span>
                </div>
            </div>
            <div>
                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{label}</p>
                {subValue && <p className="text-[9px] font-bold text-slate-500 mt-0.5 tabular-nums">{subValue}</p>}
            </div>
        </div>
    );
};

const AdminFailureManagement = () => {
    const [metrics, setMetrics] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [lastUpdated, setLastUpdated] = useState(new Date());
    const [mobileTab, setMobileTab] = useState('metrics'); // 'metrics' | 'logs'

    // 로그 필터 상태
    const [logSource, setLogSource] = useState('backend'); // 'backend' | 'collector'
    const [logLevel, setLogLevel] = useState('ERROR'); // 'ERROR' | 'WARN' | 'ALL'
    const [logQuery, setLogQuery] = useState('');
    const [logs, setLogs] = useState([]);
    const [logsLoading, setLogsLoading] = useState(false);

    // 컨테이너 재시작 / 캐시 정리 상태
    const [busyAction, setBusyAction] = useState('');
    const [actionMsg, setActionMsg] = useState(null);

    // AI 분석 사이드바
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [selectedLog, setSelectedLog] = useState(null);
    const [aiAnalysis, setAiAnalysis] = useState('');
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);

    const showMsg = (text, type = 'info') => {
        setActionMsg({ text, type });
        setTimeout(() => setActionMsg(null), 5000);
    };

    const fetchMetrics = useCallback(async () => {
        try {
            const res = await fetch('/api/admin/system/metrics', { headers: getAuthHeader() });
            if (res.ok) {
                const data = await res.json();
                setMetrics(data);
                setLastUpdated(new Date());
            }
        } catch (err) {
            console.error('Fetch metrics error:', err);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const fetchLogs = useCallback(async (src = logSource, lvl = logLevel, q = logQuery) => {
        setLogsLoading(true);
        try {
            const params = new URLSearchParams({ source: src, level: lvl, q, limit: '100' });
            const res = await fetch(`/api/admin/system/logs?${params.toString()}`, { headers: getAuthHeader() });
            if (res.ok) {
                const data = await res.json();
                setLogs(Array.isArray(data) ? data : []);
            }
        } catch (err) {
            console.error('Fetch logs error:', err);
        } finally {
            setLogsLoading(false);
        }
    }, [logSource, logLevel, logQuery]);

    useEffect(() => {
        fetchMetrics();
        const interval = setInterval(fetchMetrics, 30000);
        return () => clearInterval(interval);
    }, [fetchMetrics]);

    useEffect(() => {
        fetchLogs(logSource, logLevel, logQuery);
    }, [logSource, logLevel, fetchLogs]);

    const handleAnalyzeLog = async (logContent) => {
        setSelectedLog(logContent);
        setIsSidebarOpen(true);
        setIsAnalyzing(true);
        setAiAnalysis('');
        try {
            const res = await fetch('/api/admin/system/analyze-log', {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ log: logContent }),
            });
            if (res.ok) {
                const data = await res.json();
                setAiAnalysis(data.analysis || '분석 결과가 비어 있습니다.');
            } else {
                setAiAnalysis('AI 분석 요청 실패 (HTTP ' + res.status + ')');
            }
        } catch {
            setAiAnalysis('AI 분석 중 오류가 발생했습니다.');
        } finally {
            setIsAnalyzing(false);
        }
    };

    const handleRestartContainer = async (name) => {
        if (!window.confirm(`${name} 컨테이너를 재시작하시겠습니까?`)) return;
        setBusyAction(`restart:${name}`);
        try {
            const res = await fetch('/api/admin/system/containers/restart', {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            });
            const data = await res.json();
            showMsg(data.message || '요청 완료', data.status === 'SUCCESS' ? 'success' : 'error');
            if (name !== 'stockplus-backend-1') {
                setTimeout(fetchMetrics, 2500);
            }
        } catch {
            showMsg('컨테이너 재시작 요청 실패', 'error');
        } finally {
            setBusyAction('');
        }
    };

    const handlePruneCache = async () => {
        if (!window.confirm('Docker 빌드 캐시를 정리할까요?\n(실행 중인 컨테이너와 DB 볼륨은 건드리지 않습니다)')) return;
        setBusyAction('prune');
        try {
            const res = await fetch('/api/admin/system/docker/prune-cache', {
                method: 'POST',
                headers: getAuthHeader(),
            });
            const data = await res.json();
            showMsg(data.message || '정리 완료', data.status === 'SUCCESS' ? 'success' : 'error');
            fetchMetrics();
        } catch {
            showMsg('빌드 캐시 정리 요청 실패', 'error');
        } finally {
            setBusyAction('');
        }
    };

    const handleRestartSystem = async () => {
        if (!window.confirm('백엔드와 수집기를 함께 긴급 재시작하시겠습니까?')) return;
        try {
            const res = await fetch('/api/admin/system/restart', { method: 'POST', headers: getAuthHeader() });
            if (res.ok) showMsg('재시작 명령이 전송되었습니다. 잠시 후 새로고침하세요.', 'success');
        } catch {
            showMsg('명령 전송 실패', 'error');
        }
    };

    const prob = Number(metrics?.failureProbability || 0);
    const statusColor = prob >= 70 ? 'text-rose-500' : (prob >= 35 ? 'text-amber-500' : 'text-emerald-400');
    const containers = Array.isArray(metrics?.containers) ? metrics.containers : [];
    const disk = metrics?.disk || {};
    const dockerDf = metrics?.dockerDf || {};

    return (
        <div className="flex-1 bg-[var(--theme-bg)] p-4 lg:p-6 overflow-hidden h-[100dvh] lg:h-full flex flex-col gap-4 relative pb-20 lg:pb-5">
            {/* 헤더 */}
            <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 shrink-0">
                <div>
                    <h1 className="text-xl lg:text-2xl font-black text-[var(--theme-text)] tracking-tight uppercase italic flex items-center gap-2.5">
                        <ShieldAlert className="text-rose-500" size={26} /> AI 장애 지능 관제
                    </h1>
                    <p className="text-slate-500 text-[10px] font-bold uppercase tracking-widest mt-0.5 lg:ml-9">
                        NOC ACTIVE · 최근 갱신 {lastUpdated.toLocaleTimeString('ko-KR')}
                    </p>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                    <button
                        onClick={handleRestartSystem}
                        className="flex-1 sm:flex-none px-3.5 py-2 bg-rose-600/10 border border-rose-500/30 text-rose-400 rounded-xl font-black text-[11px] flex items-center justify-center gap-1.5 hover:bg-rose-600 hover:text-white transition-all cursor-pointer"
                    >
                        <Power size={13} /> 전체 재시작
                    </button>
                    <button
                        onClick={() => { fetchMetrics(); fetchLogs(logSource, logLevel, logQuery); }}
                        className="p-2 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl text-slate-400 hover:text-white transition-all cursor-pointer"
                        title="새로고침"
                    >
                        <RefreshCw size={16} className={isLoading || logsLoading ? 'animate-spin' : ''} />
                    </button>
                </div>
            </header>

            {actionMsg && (
                <div className={classNames(
                    'px-4 py-2.5 rounded-xl text-xs font-bold border shrink-0',
                    actionMsg.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' :
                    actionMsg.type === 'error' ? 'bg-rose-500/10 border-rose-500/30 text-rose-300' :
                    'bg-indigo-500/10 border-indigo-500/30 text-indigo-300'
                )}>
                    {actionMsg.text}
                </div>
            )}

            {/* 모바일 탭 전환 */}
            <div className="flex lg:hidden bg-[var(--theme-header)] p-1 rounded-xl border border-[var(--theme-border)] shrink-0">
                <button
                    onClick={() => setMobileTab('metrics')}
                    className={classNames('flex-1 py-1.5 rounded-lg text-xs font-black', mobileTab === 'metrics' ? 'bg-indigo-600 text-white' : 'text-slate-400')}
                >
                    상태 · 지표
                </button>
                <button
                    onClick={() => setMobileTab('logs')}
                    className={classNames('flex-1 py-1.5 rounded-lg text-xs font-black', mobileTab === 'logs' ? 'bg-rose-600 text-white' : 'text-slate-400')}
                >
                    로그 ({logs.length})
                </button>
            </div>

            <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-hidden">
                {/* 좌측 5열: 위험도 · 게이지 · 컨테이너 · 디스크/Docker · 판정 */}
                <div className={classNames(
                    'lg:col-span-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar pr-0.5',
                    mobileTab === 'logs' && 'hidden lg:flex'
                )}>
                    {/* 장애 위험도 + 실시간 판정 */}
                    <div className={classNames(
                        'rounded-2xl p-5 border shadow-xl bg-[var(--theme-header)] space-y-3',
                        prob >= 70 ? 'border-rose-500/40' : prob >= 35 ? 'border-amber-500/40' : 'border-emerald-500/30'
                    )}>
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <h3 className="text-slate-400 text-[10px] font-black uppercase tracking-widest">장애 위험도 지수 (최근 1시간 기준)</h3>
                                <div className={classNames('text-4xl font-black tracking-tighter tabular-nums mt-0.5', statusColor)}>{prob}%</div>
                            </div>
                            <div className={classNames(
                                'px-3.5 py-1.5 rounded-full text-[10.5px] font-black uppercase tracking-widest border',
                                prob >= 70 ? 'bg-rose-500/20 text-rose-400 border-rose-500/40' :
                                prob >= 35 ? 'bg-amber-500/20 text-amber-400 border-amber-500/40' :
                                'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            )}>
                                {metrics?.status || 'STABLE'}
                            </div>
                        </div>
                        <div className="bg-[var(--theme-bg)]/70 border border-[var(--theme-border)] rounded-xl p-3">
                            <div className="text-[10px] font-black text-indigo-400 uppercase tracking-wider mb-1 flex items-center gap-1.5">
                                <Brain size={12} /> System Verdict
                            </div>
                            <p className="text-xs font-bold text-[var(--theme-text)] leading-relaxed">
                                {metrics?.verdict || '지표를 불러오는 중입니다...'}
                            </p>
                        </div>
                    </div>

                    {/* 핵심 게이지 4개 */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3">
                        <GaugeChart value={metrics?.cpuLoad || 0} label="CPU LOAD" colorClass="text-indigo-400" icon={Cpu} />
                        <GaugeChart value={metrics?.memoryUsage || 0} label="JVM MEMORY" colorClass="text-cyan-400" icon={HardDrive} />
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-col items-center justify-center gap-1.5 shadow-lg">
                            <Database size={22} className="text-amber-400" />
                            <div className="text-lg font-black tabular-nums text-[var(--theme-text)]">{metrics?.dbSessions ?? '-'}</div>
                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">DB SESSIONS</p>
                        </div>
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 flex flex-col items-center justify-center gap-1.5 shadow-lg">
                            <Globe size={22} className={metrics?.kisStatus?.connected ? 'text-emerald-400' : 'text-rose-400'} />
                            <div className={classNames('text-xs font-black', metrics?.kisStatus?.connected ? 'text-emerald-400' : 'text-rose-400')}>
                                {metrics?.kisStatus?.connected ? 'CONNECTED' : 'CHECK'}
                            </div>
                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">KIS API</p>
                        </div>
                    </div>

                    {/* 컨테이너 상태 + 원클릭 재시작 */}
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-lg space-y-2.5">
                        <div className="flex items-center justify-between">
                            <h3 className="text-xs font-black text-[var(--theme-text)] flex items-center gap-1.5">
                                <Server size={14} className="text-cyan-400" /> 컨테이너 상태 및 개별 재시작
                            </h3>
                            <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                                {containers.filter(c => c.running).length}/{containers.length} Up
                            </span>
                        </div>
                        <div className="space-y-1.5">
                            {containers.map((c) => (
                                <div key={c.name} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]/70">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                            <span className={classNames('w-2 h-2 rounded-full shrink-0', c.running ? 'bg-emerald-400' : 'bg-rose-500')} />
                                            <span className="text-xs font-black text-[var(--theme-text)] truncate">{c.name}</span>
                                        </div>
                                        <div className="text-[10px] text-slate-400 truncate mt-0.5 pl-3.5">{c.status}</div>
                                    </div>
                                    <button
                                        onClick={() => handleRestartContainer(c.name)}
                                        disabled={busyAction === `restart:${c.name}`}
                                        className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-slate-800 hover:bg-indigo-600 text-slate-200 hover:text-white border border-slate-700 transition-all shrink-0 flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                    >
                                        <RotateCcw size={11} className={busyAction === `restart:${c.name}` ? 'animate-spin' : ''} />
                                        재시작
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* 디스크 · Docker 용량 + 빌드 캐시 정리 */}
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-lg space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-black text-[var(--theme-text)] flex items-center gap-1.5">
                                <HardDrive size={14} className="text-amber-400" /> 디스크 · Docker 용량
                            </h3>
                            <button
                                onClick={handlePruneCache}
                                disabled={busyAction === 'prune'}
                                className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-white border border-amber-500/30 transition-all flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                            >
                                <Trash2 size={11} /> 빌드 캐시 정리
                            </button>
                        </div>
                        <div className="space-y-2 text-xs">
                            <div>
                                <div className="flex justify-between font-bold mb-1 tabular-nums">
                                    <span className="text-slate-400">루트 디스크 (/)</span>
                                    <span className="text-[var(--theme-text)]">{disk.usedGb ?? '-'}G / {disk.totalGb ?? '-'}G ({disk.usePct ?? 0}%)</span>
                                </div>
                                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                                    <div
                                        className={classNames('h-full rounded-full transition-all', (disk.usePct || 0) > 80 ? 'bg-rose-500' : 'bg-emerald-500')}
                                        style={{ width: `${Math.min(100, disk.usePct || 0)}%` }}
                                    />
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums">
                                <div className="p-2 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]/70">
                                    <div className="text-[9.5px] text-slate-400 font-bold">Docker Images</div>
                                    <div className="text-xs font-black text-[var(--theme-text)]">{dockerDf.imagesSize || '-'}</div>
                                </div>
                                <div className="p-2 rounded-xl bg-[var(--theme-bg)]/60 border border-[var(--theme-border)]/70">
                                    <div className="text-[9.5px] text-slate-400 font-bold">Build Cache</div>
                                    <div className="text-xs font-black text-[var(--theme-text)]">{dockerDf.buildCacheSize || '-'}</div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* 우측 7열: 필터/검색 가능한 실시간 로그 뷰어 */}
                <div className={classNames(
                    'lg:col-span-7 flex flex-col bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden shadow-2xl relative min-h-0',
                    mobileTab === 'metrics' && 'hidden lg:flex'
                )}>
                    {/* 로그 툴바 */}
                    <div className="p-3.5 border-b border-[var(--theme-border)] bg-[var(--theme-bg)]/40 flex flex-col gap-2.5 shrink-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Terminal size={16} className="text-indigo-400" />
                                <h3 className="text-sm font-black text-[var(--theme-text)]">실시간 로그 피드</h3>
                                <span className="text-[10px] font-mono text-slate-400">{logs.length}줄</span>
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap">
                                <div className="inline-flex bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                                    {[{ id: 'backend', label: 'Backend' }, { id: 'collector', label: 'Collector' }].map(s => (
                                        <button
                                            key={s.id}
                                            onClick={() => setLogSource(s.id)}
                                            className={classNames('px-2.5 py-1 rounded-md text-[10px] font-black cursor-pointer', logSource === s.id ? 'bg-indigo-600 text-white' : 'text-slate-400')}
                                        >
                                            {s.label}
                                        </button>
                                    ))}
                                </div>
                                <div className="inline-flex bg-[var(--theme-bg)] p-0.5 rounded-lg border border-[var(--theme-border)]">
                                    {[{ id: 'ERROR', label: 'ERROR' }, { id: 'WARN', label: 'WARN+' }, { id: 'ALL', label: 'ALL' }].map(lv => (
                                        <button
                                            key={lv.id}
                                            onClick={() => setLogLevel(lv.id)}
                                            className={classNames(
                                                'px-2 py-1 rounded-md text-[10px] font-black cursor-pointer',
                                                logLevel === lv.id ? (lv.id === 'ERROR' ? 'bg-rose-600 text-white' : 'bg-amber-600 text-white') : 'text-slate-400'
                                            )}
                                        >
                                            {lv.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {/* 검색 */}
                        <form
                            onSubmit={(e) => { e.preventDefault(); fetchLogs(logSource, logLevel, logQuery); }}
                            className="flex items-center gap-2"
                        >
                            <div className="relative flex-1">
                                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                                <input
                                    type="text"
                                    value={logQuery}
                                    onChange={(e) => setLogQuery(e.target.value)}
                                    placeholder="키워드 검색 (예: KisVts, magazine, Exception...)"
                                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs text-[var(--theme-text)] outline-none focus:border-indigo-500"
                                />
                            </div>
                            <button
                                type="submit"
                                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-black cursor-pointer"
                            >
                                조회
                            </button>
                        </form>
                    </div>

                    {/* 로그 목록 */}
                    <div className="flex-1 overflow-y-auto p-3.5 font-mono text-[11px] space-y-2 custom-scrollbar bg-black/20 select-text">
                        {logsLoading ? (
                            <div className="py-12 text-center text-slate-500">로그 불러오는 중...</div>
                        ) : logs.length === 0 ? (
                            <div className="py-12 text-center text-emerald-400/80 font-sans font-bold text-xs">
                                조건에 맞는 로그가 없습니다. (깨끗한 상태)
                            </div>
                        ) : (
                            logs.map((log, idx) => {
                                const isCritical = log.includes('Critical') || log.includes('ERROR') || log.includes('Traceback');
                                const isWarn = log.includes('WARN');
                                return (
                                    <div
                                        key={idx}
                                        className={classNames(
                                            'p-2.5 rounded-xl border group relative',
                                            isCritical ? 'bg-rose-500/10 border-rose-500/30 text-rose-300' :
                                            isWarn ? 'bg-amber-500/10 border-amber-500/25 text-amber-200' :
                                            'bg-[var(--theme-bg)]/50 border-[var(--theme-border)] text-slate-300'
                                        )}
                                    >
                                        <div className="flex items-start gap-2 pr-16">
                                            <Zap size={12} className={classNames('mt-0.5 shrink-0', isCritical ? 'text-rose-400' : isWarn ? 'text-amber-400' : 'text-slate-500')} />
                                            <span className="break-all font-medium leading-relaxed">{log}</span>
                                        </div>
                                        <button
                                            onClick={() => handleAnalyzeLog(log)}
                                            className="absolute right-2 top-2 opacity-80 lg:opacity-0 lg:group-hover:opacity-100 transition-all flex items-center gap-1 bg-indigo-600 text-white px-2 py-1 rounded-md font-sans font-black text-[9px] uppercase cursor-pointer"
                                        >
                                            <Brain size={11} /> AI
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>

                    {/* AI Debugging Report 사이드 패널 */}
                    <div className={classNames(
                        'absolute inset-y-0 right-0 w-full lg:w-[420px] bg-[var(--theme-header)] border-l border-[var(--theme-border)] shadow-2xl z-30 transition-transform duration-300 flex flex-col',
                        isSidebarOpen ? 'translate-x-0' : 'translate-x-full'
                    )}>
                        <div className="p-4 border-b border-[var(--theme-border)] bg-[var(--theme-bg)] flex justify-between items-center shrink-0">
                            <div className="flex items-center gap-2">
                                <Brain className="text-indigo-400" size={18} />
                                <h3 className="text-sm font-black text-[var(--theme-text)]">AI Debugging Report</h3>
                            </div>
                            <button onClick={() => setIsSidebarOpen(false)} className="p-1.5 text-slate-400 hover:text-white"><X size={18} /></button>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4 custom-scrollbar space-y-4">
                            {selectedLog && (
                                <div>
                                    <h4 className="text-[10px] font-black text-slate-400 uppercase mb-1.5">Target Log</h4>
                                    <div className="bg-[var(--theme-bg)] p-2.5 rounded-xl border border-[var(--theme-border)] font-mono text-[10px] text-rose-400 break-all">{selectedLog}</div>
                                </div>
                            )}
                            <div>
                                <h4 className="text-[10px] font-black text-indigo-400 uppercase mb-2 flex items-center gap-1.5">
                                    <Activity size={12} /> Analysis &amp; Resolution
                                </h4>
                                {isAnalyzing ? (
                                    <div className="py-12 flex flex-col items-center gap-2 text-slate-400 text-xs">
                                        <RefreshCw size={24} className="animate-spin text-indigo-400" />
                                        로그 분석 중...
                                    </div>
                                ) : (
                                    <div className="text-xs text-[var(--theme-text)] leading-relaxed whitespace-pre-wrap">{aiAnalysis || '로그의 AI 버튼을 눌러 분석하세요.'}</div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
};

export default AdminFailureManagement;
