import React, { useState, useEffect } from 'react';
import { getAuthHeader, fetchStockPrice } from '../api/stockApi';
import { Calendar, Download, TrendingUp, Loader2, Award, X, Brain, CheckCircle2, AlertCircle, BarChart3, Activity, ArrowUpRight, ArrowDownRight, HelpCircle, Info, ThumbsUp, Ghost, Package, CloudRain, ThumbsDown, Sparkles, Zap, Target } from 'lucide-react';
import classNames from 'classnames';
import { getStockStatusBadge } from '../utils/stockUtils';

import { useNavigate } from 'react-router-dom';

const NextLeaderDashboard = () => {
    const navigate = useNavigate();

    // [v36.60] Zero-Trust UI Security: ADMIN 권한 확인 및 미승인 시 즉시 퇴출
    useEffect(() => {
        const userRole = localStorage.getItem('role');
        if (userRole !== 'ADMIN') {
            console.error(">>> [SECURITY ALERT] Unauthorized access attempt to Next Leaders Dashboard.");
            alert("관리자 전용 영역입니다. 접근 권한이 없습니다.");
            navigate('/');
        }
    }, [navigate]);

    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
    const [nextLeaders, setNextLeaders] = useState([]);
    const [liveLeaders, setLiveLeaders] = useState([]);
    const [stockBadges, setStockBadges] = useState({});
    const [isLoading, setIsLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('ranking'); 
    const [isHelpModalOpen, setIsHelpModalOpen] = useState(false); 
    const [isFeedbackHelpOpen, setIsFeedbackHelpOpen] = useState(false); 
    const [isReasonHelpOpen, setIsReasonHelpOpen] = useState(false); 

    const [reviewData, setReviewData] = useState({ modelPerformance: [], pastRecommendations: [], summary: {} });
    const [aiStrategyMode, setAiStrategyMode] = useState('BALANCED');
    const [reviewMinScore, setReviewMinScore] = useState(0); // 0 | 65 | 70
    const [reviewResultFilter, setReviewResultFilter] = useState('ALL'); // 'ALL' | 'SUCCESS' | 'FAIL'
    const [reviewSort, setReviewSort] = useState('date'); // 'date' | 'ret_desc' | 'ret_asc'
    const [reviewLimit, setReviewLimit] = useState(30);

    useEffect(() => {
        fetch('/api/admin/collector/config', { headers: getAuthHeader() })
            .then(res => res.ok ? res.json() : null)
            .then(conf => {
                if (conf?.ai_strategy_mode) setAiStrategyMode(conf.ai_strategy_mode);
            })
            .catch(() => {});
        fetch('/api/admin/intelligence/ai-review', { headers: getAuthHeader() })
            .then(res => res.ok ? res.json() : null)
            .then(json => {
                if (json?.modelPerformance) setReviewData(prev => prev.modelPerformance?.length ? prev : json);
            })
            .catch(() => {});
    }, []);

    const fetchNextLeaders = async (date) => {
        try {
            setIsLoading(true);
            const res = await fetch(`/api/admin/intelligence/next-leaders?date=${date}`, {
                headers: getAuthHeader()
            });
            if (res.ok) {
                const json = await res.json();
                setNextLeaders(json);
                // 종목별 상태 배지(정지, 주의, 경고 등) 비동기 조회
                if (Array.isArray(json) && json.length > 0) {
                    Promise.all(json.map(async (item) => {
                        try {
                            const priceData = await fetchStockPrice(item.stock_code);
                            return { code: item.stock_code, data: priceData };
                        } catch (e) {
                            return { code: item.stock_code, data: null };
                        }
                    })).then(results => {
                        const badgeMap = {};
                        results.forEach(r => {
                            if (r.data) badgeMap[r.code] = r.data;
                        });
                        setStockBadges(prev => ({ ...prev, ...badgeMap }));
                    });
                }
            }
        } catch (e) {
            console.error("Fetch Error:", e);
        } finally {
            setIsLoading(false);
        }
    };

    const handleFeedback = async (stockCode, feedbackTag) => {
        try {
            setNextLeaders(prev => prev.map(item => 
                item.stock_code === stockCode ? { ...item, feedback_tag: feedbackTag } : item
            ));

            const res = await fetch(`/api/admin/intelligence/next-leaders/feedback`, {
                method: 'POST',
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ stockCode, date: selectedDate, feedbackTag })
            });
            
            if (!res.ok) {
                fetchNextLeaders(selectedDate);
            }
        } catch (e) {
            console.error("Feedback Error:", e);
        }
    };

    const [candidateData, setCandidateData] = useState({ candidates: [], passCount: 0, currentHoldings: 0, maxHoldings: 7, buyHoldEnabled: false, topPick: null, latestDate: '' });

    const fetchLiveLeaders = async () => {
        try {
            setIsLoading(true);
            const res = await fetch(`/api/admin/intelligence/next-leaders/candidates`, {
                headers: getAuthHeader()
            });
            if (res.ok) {
                const json = await res.json();
                setCandidateData(json || { candidates: [] });
            }
        } catch (e) {
            console.error("Candidates Fetch Error:", e);
        } finally {
            setIsLoading(false);
        }
    };

    const fetchReviewData = async () => {
        try {
            setIsLoading(true);
            const res = await fetch(`/api/admin/intelligence/ai-review`, {
                headers: getAuthHeader()
            });
            if (res.ok) {
                const json = await res.json();
                setReviewData(json);
            }
        } catch (e) {
            console.error("Review Data Fetch Error:", e);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        if (activeTab === 'ranking') {
            fetchNextLeaders(selectedDate);
        } else if (activeTab === 'live') {
            fetchLiveLeaders();
        } else {
            fetchReviewData();
        }
    }, [selectedDate, activeTab]);

    const downloadExcel = () => {
        if (nextLeaders.length === 0) return;
        const script = document.createElement("script");
        script.src = "https://cdn.sheetjs.com/xlsx-latest/package/dist/xlsx.full.min.js";
        script.onload = () => {
            const XLSX = window.XLSX;
            const excelData = nextLeaders.map((item, idx) => ({
                "순위": idx + 1,
                "종목명": item.stock_name,
                "종목코드": item.stock_code,
                "총점": parseFloat(item.total_score.toFixed(1)),
                "복기태그": item.feedback_tag || "",
                "선발사유": item.reason
            }));
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "NextLeaders");
            XLSX.writeFile(workbook, `StockPlus_NextLeaders_${selectedDate}.xlsx`);
        };
        document.head.appendChild(script);
    };

    const renderRankingTab = () => (
        <div id="next-leader-ranking-area" className="flex-1 w-full min-w-0 max-w-full min-h-[480px] bg-[var(--theme-header)] transition-colors duration-500/50 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl lg:rounded-3xl overflow-hidden shadow-2xl backdrop-blur-sm flex flex-col mx-0 lg:mx-0 animate-in fade-in duration-500">
            <div className="p-3 border-b border-[var(--theme-border)] transition-colors duration-500 flex items-center justify-between bg-[var(--theme-header)] transition-colors duration-500/80 shrink-0">
                <div className="flex items-center gap-2">
                    <h3 className="text-[var(--theme-text)] text-xs lg:text-base font-black flex items-center gap-1.5 uppercase tracking-tighter transition-colors">
                        <TrendingUp className="text-rose-500" size={16} /> 바닥 탈출 Top 10
                    </h3>
                    <button onClick={() => setIsHelpModalOpen(true)} className="text-slate-500 hover:text-indigo-400 transition-colors"><HelpCircle size={16} /></button>
                </div>
                <div className="flex items-center gap-2">
                    <span className="hidden sm:inline text-[9px] text-slate-500 font-mono italic">Daily Top 10 Elite Analysis</span>
                </div>
            </div>

            <div className="w-full min-w-0 overflow-x-auto sm:overflow-visible flex-1 relative">
                <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-20 bg-[var(--theme-header)] transition-colors duration-500 shadow-sm">
                        <tr>
                            <th className="px-1.5 sm:px-3 lg:px-5 py-2 sm:py-3 text-[9px] sm:text-[10px] font-black text-slate-500 uppercase tracking-widest bg-[var(--theme-header)] text-center w-7 sm:w-16">Rank</th>
                            <th className="px-1.5 sm:px-3 lg:px-5 py-2 sm:py-3 text-[9px] sm:text-[10px] font-black text-slate-500 uppercase tracking-widest bg-[var(--theme-header)] w-24 sm:w-28 lg:w-36">Stock</th>
                            <th className="px-1 sm:px-3 lg:px-4 py-2 sm:py-3 text-[8.5px] sm:text-[10px] font-black text-slate-500 uppercase tracking-widest text-center bg-[var(--theme-header)] w-11 sm:w-16">Total</th>
                            <th className="px-1 sm:px-3 lg:px-5 py-2 sm:py-3 text-[8.5px] sm:text-[10px] font-black text-slate-500 uppercase tracking-widest bg-[var(--theme-header)] w-[68px] xs:w-[82px] sm:w-auto text-center sm:text-left">
                                <span className="sm:hidden">점수(Q·L·T·X·S)</span>
                                <span className="hidden sm:inline">Score Breakdown (Q / L / T / P / X / S)</span>
                            </th>
                            <th className="px-1.5 sm:px-3 lg:px-5 py-2 sm:py-3 text-[8.5px] sm:text-[10px] font-black text-slate-500 uppercase tracking-widest bg-[var(--theme-header)] sm:min-w-[260px] lg:min-w-[340px]">
                                <div className="flex items-center gap-1">
                                    Reason
                                    <button onClick={() => setIsReasonHelpOpen(true)} className="text-slate-600 hover:text-indigo-400 transition-colors"><HelpCircle size={12} /></button>
                                </div>
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                        {isLoading ? (
                            <tr><td colSpan="5" className="py-20 text-center"><Loader2 size={32} className="animate-spin text-indigo-500 mx-auto mb-4" /><p className="text-slate-500 text-[10px] font-bold uppercase animate-pulse">Analyzing...</p></td></tr>
                        ) : nextLeaders.length > 0 ? (
                            nextLeaders.map((item, idx) => (
                                <tr key={item.id} className="group hover:bg-indigo-600/5 transition-colors">
                                    <td className="px-1.5 sm:px-3 lg:px-5 py-1.5 sm:py-2 text-center">
                                        <div className={classNames("w-5 h-5 sm:w-7 sm:h-7 lg:w-8 lg:h-8 rounded-md sm:rounded-lg flex items-center justify-center font-black text-[10px] sm:text-xs lg:text-sm shadow-inner mx-auto", idx < 3 ? "bg-indigo-600 text-white" : "bg-[var(--theme-bg)] text-slate-500 border border-[var(--theme-border)] transition-colors")}>
                                            {idx + 1}
                                        </div>
                                    </td>
                                    <td className="px-1.5 sm:px-3 lg:px-5 py-1.5 sm:py-2 min-w-0">
                                        <div 
                                             className="flex flex-col transition-colors cursor-pointer group/stock"
                                             onClick={() => navigate(`/stock/${item.stock_code}`, { state: { stockName: item.stock_name, fromLabel: '넥스트리더스' } })}
                                        >
                                            <div className="flex items-center gap-1 flex-wrap min-w-0">
                                                <span className="text-[var(--theme-text)] font-black text-[11px] sm:text-xs lg:text-sm group-hover:text-indigo-400 transition-colors truncate max-w-[65px] xs:max-w-[85px] sm:max-w-none">
                                                    {item.stock_name}
                                                </span>
                                                {(() => {
                                                    const badge = getStockStatusBadge(stockBadges[item.stock_code]);
                                                    if (!badge) return null;
                                                    return (
                                                        <span className={classNames("text-[8px] sm:text-[9px] px-1 py-0.2 rounded border leading-tight shrink-0", badge.color)}>
                                                            {badge.label}
                                                        </span>
                                                    );
                                                })()}
                                                <ArrowUpRight size={11} className="opacity-0 group-hover/stock:opacity-100 transition-opacity text-indigo-400 hidden sm:inline" />
                                            </div>
                                            <span className="text-slate-500 font-mono text-[8px] sm:text-[9px] font-black">{item.stock_code}</span>
                                        </div>
                                    </td>
                                    <td className="px-1 sm:px-3 lg:px-4 py-1.5 sm:py-2 text-center">
                                        <div className="inline-block px-1.5 sm:px-2.5 py-0.2 sm:py-0.5 bg-[var(--theme-bg)] rounded-full border border-[var(--theme-border)] transition-colors">
                                            <span className="text-indigo-500 font-black text-[10.5px] sm:text-xs lg:text-sm">{item.total_score.toFixed(1)}</span>
                                        </div>
                                    </td>
                                    <td className="px-1 sm:px-3 lg:px-5 py-1.5 sm:py-2 w-[68px] xs:w-[82px] sm:w-auto">
                                        <div className="flex items-center justify-center sm:justify-start gap-0.5 sm:gap-2">
                                            {[ 
                                                { label: 'Q', score: item.algo_score, color: 'bg-rose-500' },
                                                { label: 'L', score: item.lstm_score, color: 'bg-indigo-500' },
                                                { label: 'T', score: item.tcn_score, color: 'bg-pink-500' },
                                                { label: 'P', score: item.patchtst_score, color: 'bg-violet-500' },
                                                { label: 'X', score: item.xgb_score, color: 'bg-cyan-500' },
                                                { label: 'S', score: item.smart_money_score, color: 'bg-orange-500' }
                                            ].map((m, i) => (
                                                <div key={i} className="flex flex-col gap-0.5 w-2.5 xs:w-3.5 sm:w-9 lg:w-11" title={`${m.label}: ${(m.score || 0).toFixed(0)}점`}>
                                                    <div className="flex justify-between text-[6px] xs:text-[7px] font-bold text-slate-500 uppercase">
                                                        <span>{m.label}</span>
                                                        <span className="hidden sm:inline">{(m.score || 0).toFixed(0)}</span>
                                                    </div>
                                                    <div className="h-1 bg-slate-800 rounded-full overflow-hidden">
                                                        <div className={classNames("h-full", m.color)} style={{width: `${m.score || 0}%`}}></div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </td>
                                    <td className="px-1.5 sm:px-3 lg:px-5 py-1.5 sm:py-2">
                                        <div className="flex flex-wrap gap-0.5 sm:gap-1 transition-colors">
                                            {item.reason.split(',').map((r, i) => {
                                                const txt = r.trim();
                                                const isHot = txt.includes('★') || txt.includes('오판');
                                                const isGood = txt.includes('고수익') || txt.includes('고성장');
                                                const isSupply = txt.includes('수급포착');
                                                const isNoise = txt.includes('노이즈');
                                                
                                                return (
                                                    <span key={i} className={classNames(
                                                        "px-1 sm:px-1.5 py-0.2 sm:py-0.5 text-[7.5px] sm:text-[8.5px] lg:text-[9.5px] font-black rounded border transition-all uppercase tracking-wider shadow-xs",
                                                        isHot ? "bg-rose-500/20 text-rose-500 border-rose-500/40" :
                                                        isGood ? "bg-emerald-600/20 text-emerald-400 border-emerald-500/40" :
                                                        isSupply ? "bg-violet-600/20 text-violet-400 border-violet-500/40" :
                                                        isNoise ? "bg-blue-500/20 text-blue-400 border-blue-500/40" :
                                                        "bg-slate-500/10 text-slate-400 border-slate-500/20"
                                                    )}>
                                                        {txt}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr><td colSpan="5" className="py-20 text-center text-slate-600 font-bold italic text-xs uppercase tracking-widest">No Data Available</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );

    const renderLiveTab = () => {
        const list = Array.isArray(candidateData?.candidates) ? candidateData.candidates : [];
        const tp = candidateData?.topPick;
        return (
            <div id="next-leader-live-area" className="flex-1 w-full min-w-0 max-w-full min-h-[480px] flex flex-col gap-3 lg:gap-4 overflow-y-auto custom-scrollbar animate-in fade-in duration-500">
                {/* 상단 실전 규칙 상태 바 4칸 */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 lg:gap-3 shrink-0">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-3.5 shadow-lg">
                        <span className="text-[10px] font-black text-slate-400 block">매수 후보 통과 (65점↑)</span>
                        <span className="text-xl font-black font-mono text-emerald-400 mt-0.5 block">
                            {candidateData?.passCount ?? 0}개
                        </span>
                        <span className="text-[9.5px] text-slate-500 font-bold">기준일: {candidateData?.latestDate || '-'}</span>
                    </div>
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-3.5 shadow-lg">
                        <span className="text-[10px] font-black text-slate-400 block">현재 보유 슬롯</span>
                        <span className={classNames("text-xl font-black font-mono mt-0.5 block", candidateData?.slotFull ? "text-rose-400" : "text-cyan-400")}>
                            {candidateData?.currentHoldings ?? 0} / {candidateData?.maxHoldings ?? 7}종목
                        </span>
                        <span className="text-[9.5px] text-slate-500 font-bold">{candidateData?.slotFull ? '슬롯 만석 (신규 중단)' : '여유 슬롯 있음'}</span>
                    </div>
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-3.5 shadow-lg">
                        <span className="text-[10px] font-black text-slate-400 block">모의투자 매수 스위치</span>
                        <span className={classNames("text-base font-black mt-1 block", candidateData?.buyHoldEnabled ? "text-amber-400" : "text-emerald-400")}>
                            {candidateData?.buyHoldEnabled ? '관망 (매수중단)' : '자동 매수 가동중'}
                        </span>
                        <span className="text-[9.5px] text-slate-500 font-bold">KIS_VTS 실전 연동</span>
                    </div>
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-3.5 shadow-lg">
                        <span className="text-[10px] font-black text-slate-400 block">예상 1순위 후보</span>
                        {tp ? (
                            <>
                                <span
                                    onClick={() => navigate(`/stock/${tp.stock_code}`, { state: { stockName: tp.stock_name, fromLabel: '넥스트리더스' } })}
                                    className="text-sm font-black text-indigo-400 mt-0.5 block truncate cursor-pointer hover:underline"
                                >
                                    {tp.stock_name} ({Number(tp.total_score).toFixed(1)})
                                </span>
                                <span className="text-[9.5px] text-slate-400 font-bold">예정 전략: {tp.plannedStyle}</span>
                            </>
                        ) : (
                            <>
                                <span className="text-sm font-black text-slate-500 mt-0.5 block">통과 종목 없음</span>
                                <span className="text-[9.5px] text-slate-500 font-bold">65점↑ 미보유 기준</span>
                            </>
                        )}
                    </div>
                </div>

                {/* 후보 판정 테이블 */}
                <div className="flex-1 min-h-[360px] bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl lg:rounded-3xl overflow-hidden shadow-2xl flex flex-col">
                    <div className="p-3 border-b border-[var(--theme-border)] flex items-center justify-between shrink-0">
                        <div className="flex items-center gap-2">
                            <Target className="text-emerald-400" size={16} />
                            <h3 className="text-[var(--theme-text)] text-xs lg:text-sm font-black tracking-tight">
                                AI 모의투자 매수 후보 모니터 (실전 규칙 1:1)
                            </h3>
                        </div>
                        <button onClick={fetchLiveLeaders} className="text-xs font-black text-slate-400 hover:text-emerald-400 transition-colors flex items-center gap-1 cursor-pointer">
                            <Activity size={13} /> 갱신
                        </button>
                    </div>

                    <div className="w-full overflow-x-auto flex-1">
                        <table className="w-full text-left border-collapse">
                            <thead className="sticky top-0 z-10 bg-[var(--theme-header)] shadow-sm">
                                <tr>
                                    <th className="px-2 sm:px-4 py-2.5 text-[10px] font-black text-slate-500 uppercase text-center w-10">#</th>
                                    <th className="px-2 sm:px-4 py-2.5 text-[10px] font-black text-slate-500 uppercase">종목</th>
                                    <th className="px-2 sm:px-3 py-2.5 text-[10px] font-black text-slate-500 uppercase text-center">종합점수 (65↑)</th>
                                    <th className="hidden sm:table-cell px-3 py-2.5 text-[10px] font-black text-slate-500 uppercase text-center">수급 / Patch</th>
                                    <th className="px-2 sm:px-3 py-2.5 text-[10px] font-black text-slate-500 uppercase text-center">예정 전략</th>
                                    <th className="px-2 sm:px-3 py-2.5 text-[10px] font-black text-slate-500 uppercase text-center">매수 판정</th>
                                    <th className="hidden md:table-cell px-4 py-2.5 text-[10px] font-black text-slate-500 uppercase">핵심 사유</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                                {isLoading ? (
                                    <tr><td colSpan="7" className="py-16 text-center"><Loader2 className="animate-spin text-emerald-500 mx-auto" size={28} /></td></tr>
                                ) : list.length > 0 ? (
                                    list.map((item, idx) => {
                                        const score = Number(item.total_score || 0);
                                        const gap = Number(item.scoreGap || 0);
                                        const vc = item.verdictCode;
                                        const badgeCls =
                                            vc === 'PASS' ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35' :
                                            vc === 'HELD' ? 'bg-cyan-500/15 text-cyan-400 border-cyan-500/35' :
                                            vc === 'HOLD' ? 'bg-amber-500/15 text-amber-400 border-amber-500/35' :
                                            vc === 'FULL' ? 'bg-rose-500/15 text-rose-400 border-rose-500/35' :
                                            'bg-slate-500/10 text-slate-400 border-slate-500/25';
                                        const styleCls =
                                            item.plannedStyle === 'MID' ? 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30' :
                                            item.plannedStyle === 'SWING' ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' :
                                            'bg-slate-500/10 text-slate-400 border-slate-500/20';
                                        const tags = String(item.reason || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 3);
                                        return (
                                            <tr key={item.stock_code} className="hover:bg-[var(--theme-bg)]/40 transition-colors">
                                                <td className="px-2 sm:px-4 py-2.5 text-center font-mono text-xs font-black text-slate-400">{idx + 1}</td>
                                                <td
                                                    className="px-2 sm:px-4 py-2.5 cursor-pointer group"
                                                    onClick={() => navigate(`/stock/${item.stock_code}`, { state: { stockName: item.stock_name, fromLabel: '넥스트리더스' } })}
                                                >
                                                    <div className="font-black text-xs sm:text-sm text-[var(--theme-text)] group-hover:text-emerald-400 transition-colors truncate max-w-[110px] sm:max-w-none">
                                                        {item.stock_name}
                                                    </div>
                                                    <div className="text-[9.5px] font-mono text-slate-500">{item.stock_code}</div>
                                                </td>
                                                <td className="px-2 sm:px-3 py-2.5 text-center font-mono whitespace-nowrap">
                                                    <div className={classNames("text-xs sm:text-sm font-black", score >= 65 ? "text-emerald-400" : "text-slate-300")}>
                                                        {score.toFixed(1)}점
                                                    </div>
                                                    <div className={classNames("text-[9.5px] font-bold", gap >= 0 ? "text-emerald-500" : "text-rose-400")}>
                                                        {gap >= 0 ? `+${gap.toFixed(1)} 통과` : `${gap.toFixed(1)} 부족`}
                                                    </div>
                                                </td>
                                                <td className="hidden sm:table-cell px-3 py-2.5 text-center font-mono text-[11px] text-slate-300 whitespace-nowrap">
                                                    <span>SM {Number(item.smart_money_score || 0).toFixed(0)}</span>
                                                    <span className="text-slate-600 mx-1">/</span>
                                                    <span>P {Number(item.patchtst_score || 0).toFixed(0)}</span>
                                                </td>
                                                <td className="px-2 sm:px-3 py-2.5 text-center">
                                                    <span className={classNames("px-2 py-0.5 rounded-md text-[10px] font-black border", styleCls)}>
                                                        {item.plannedStyle}
                                                    </span>
                                                </td>
                                                <td className="px-2 sm:px-3 py-2.5 text-center whitespace-nowrap">
                                                    <span className={classNames("px-2 py-0.5 rounded-full text-[10px] font-black border", badgeCls)}>
                                                        {item.verdict}
                                                    </span>
                                                </td>
                                                <td className="hidden md:table-cell px-4 py-2.5">
                                                    <div className="flex flex-wrap gap-1">
                                                        {tags.map((t, i) => (
                                                            <span key={i} className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-[var(--theme-bg)] text-slate-400 border border-[var(--theme-border)]">
                                                                {t}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                ) : (
                                    <tr><td colSpan="7" className="py-16 text-center text-slate-500 text-xs font-bold">매수 후보 데이터가 없습니다.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        );
    };

    const renderReviewTab = () => {
        const s = reviewData.summary || {};
        const allPast = (reviewData.pastRecommendations || []).map(item => {
            const ret = item.return_pct !== undefined && item.return_pct !== null
                ? Number(item.return_pct)
                : (item.price_at_recom > 0 ? ((item.price_after_3d - item.price_at_recom) / item.price_at_recom) * 100 : 0);
            return { ...item, _ret: ret, _score: Number(item.total_score || 0) };
        });

        // 점수 구간별 실제 성과 비교 (최근 검증 100건 기준)
        const bands = [
            { label: '70점↑ (S급)', test: x => x._score >= 70, cls: 'text-rose-400 border-rose-500/30 bg-rose-500/10' },
            { label: '65~69점 (매수후보)', test: x => x._score >= 65 && x._score < 70, cls: 'text-amber-400 border-amber-500/30 bg-amber-500/10' },
            { label: '60~64점 (관심)', test: x => x._score >= 60 && x._score < 65, cls: 'text-indigo-400 border-indigo-500/30 bg-indigo-500/10' },
            { label: '60점 미만', test: x => x._score < 60, cls: 'text-slate-400 border-slate-600/40 bg-slate-700/20' },
        ].map(b => {
            const rows = allPast.filter(b.test);
            const wins = rows.filter(r => r.hit_result === 'SUCCESS').length;
            const avgRet = rows.length ? (rows.reduce((a, r) => a + r._ret, 0) / rows.length) : 0;
            return { ...b, cnt: rows.length, hitRate: rows.length ? (wins / rows.length * 100).toFixed(1) : '-', avgRet: rows.length ? avgRet.toFixed(2) : '-' };
        });

        // 필터 + 정렬 적용
        const filteredPast = allPast
            .filter(x => x._score >= reviewMinScore)
            .filter(x => reviewResultFilter === 'ALL' ? true : x.hit_result === reviewResultFilter)
            .sort((a, b) => {
                if (reviewSort === 'ret_desc') return b._ret - a._ret;
                if (reviewSort === 'ret_asc') return a._ret - b._ret;
                return 0; // 기본: 서버 정렬(최신순)
            });

        const avgRetVal = Number(s.avg_return_rate || 0);
        const avgWin = Number(s.avg_win_rate || 0);
        const avgLoss = Number(s.avg_loss_rate || 0);
        const payoffRatio = avgLoss < 0 ? (avgWin / Math.abs(avgLoss)).toFixed(2) : '-';

        return (
        <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-4 lg:gap-6 animate-in slide-in-from-bottom-4 duration-500 pb-10 px-1">
            {/* 사후 검증 종합 성적 카드 (5열) */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-xl flex flex-col gap-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1">
                        <Target size={12} className="text-emerald-400" /> 최근 30일 적중률
                    </span>
                    <span className="text-xl lg:text-2xl font-black font-mono text-emerald-400 tracking-tight">
                        {s.recent_30d_hit_rate || 0}%
                    </span>
                    <span className="text-[9px] text-slate-500 font-bold">누적 평균 승률 {s.overall_hit_rate || 0}%</span>
                </div>

                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-xl flex flex-col gap-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1">
                        <TrendingUp size={12} className="text-rose-400" /> 평균 수익률 (T+2)
                    </span>
                    <span className={classNames("text-xl lg:text-2xl font-black font-mono tracking-tight", avgRetVal >= 0 ? "text-rose-400" : "text-blue-400")}>
                        {avgRetVal >= 0 ? '+' : ''}{avgRetVal.toFixed(2)}%
                    </span>
                    <span className="text-[9px] text-slate-500 font-bold">전체 검증 건 평균</span>
                </div>

                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-xl flex flex-col gap-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1">
                        <Activity size={12} className="text-amber-400" /> 손익비 (승 / 패)
                    </span>
                    <span className="text-xl lg:text-2xl font-black font-mono text-amber-400 tracking-tight">
                        {payoffRatio === '-' ? '-' : `${payoffRatio} : 1`}
                    </span>
                    <span className="text-[9px] text-slate-500 font-bold">승 {avgWin > 0 ? `+${avgWin}%` : '-'} / 패 {avgLoss < 0 ? `${avgLoss}%` : '-'}</span>
                </div>

                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-xl flex flex-col gap-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1">
                        <Award size={12} className="text-amber-400" /> 이달의 최고 수익 픽
                    </span>
                    <span className="text-base lg:text-lg font-black text-[var(--theme-text)] truncate">
                        {s.best_pick_name || '-'}
                    </span>
                    <span className="text-xs font-mono font-black text-rose-500">
                        +{s.best_pick_return || 0}% 달성
                    </span>
                </div>

                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-xl flex flex-col gap-1 col-span-2 lg:col-span-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1">
                        <CheckCircle2 size={12} className="text-indigo-400" /> 전체 검증 완료
                    </span>
                    <span className="text-xl lg:text-2xl font-black font-mono text-indigo-400 tracking-tight">
                        {s.total_evaluated ? Number(s.total_evaluated).toLocaleString() : 0}건
                    </span>
                    <span className="text-[9px] text-slate-500 font-bold">성공 {s.success_cnt || 0}건 확정</span>
                </div>
            </div>

            {/* 점수 구간별 실제 성과 비교 */}
            {allPast.length > 0 && (
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 lg:p-5 shadow-xl">
                    <div className="flex items-center justify-between mb-3">
                        <h4 className="text-xs font-black text-[var(--theme-text)] uppercase tracking-wider flex items-center gap-2">
                            <Target size={14} className="text-indigo-400" /> 점수대별 실측 성과 (최근 검증 {allPast.length}건)
                        </h4>
                        <span className="text-[10px] text-slate-500 font-bold">기준: 65점↑ 실전 매수 후보</span>
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {bands.map((b) => (
                            <div key={b.label} className={classNames("rounded-xl border p-3 flex flex-col gap-1", b.cls)}>
                                <div className="text-[11px] font-black">{b.label}</div>
                                <div className="flex items-baseline justify-between mt-1">
                                    <span className="text-lg font-black font-mono">{b.hitRate === '-' ? '-' : `${b.hitRate}%`}</span>
                                    <span className={classNames("text-xs font-black font-mono", Number(b.avgRet) > 0 ? "text-rose-400" : Number(b.avgRet) < 0 ? "text-blue-400" : "text-slate-400")}>
                                        {b.avgRet === '-' ? '-' : `${Number(b.avgRet) >= 0 ? '+' : ''}${b.avgRet}%`}
                                    </span>
                                </div>
                                <div className="text-[10px] opacity-75 font-bold">표본 {b.cnt}건</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                {reviewData.modelPerformance.map((m, i) => {
                    const color = m.model_name === 'LSTM' ? '#6366f1'
                        : (m.model_name === 'TCN' ? '#f43f5e'
                        : (m.model_name === 'PatchTST' ? '#8b5cf6' : '#06b6d4'));
                    const textColor = m.model_name === 'LSTM' ? 'text-indigo-600'
                        : (m.model_name === 'TCN' ? 'text-rose-600'
                        : (m.model_name === 'PatchTST' ? 'text-violet-500' : 'text-cyan-600'));

                    return (
                        <div key={i} className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-3xl p-5 shadow-xl flex flex-col items-center gap-4 group hover:border-indigo-500/30 transition-all overflow-hidden">
                            <div className="flex justify-center w-full items-center">
                                <h4 className="text-[var(--theme-text)] font-black text-xs lg:text-sm uppercase tracking-[0.15em] flex items-center gap-2 transition-colors">
                                    <Brain size={16} style={{ color }} /> {m.model_name} Engine
                                </h4>
                            </div>
                            
                            <div className="flex items-center justify-center w-full gap-3">
                                <div className="relative flex items-center justify-center flex-col gap-1.5">
                                    <div className="relative flex items-center justify-center">
                                        <svg viewBox="0 0 112 112" className="w-24 h-24 xl:w-28 xl:h-28 transform -rotate-90">
                                            <circle cx="56" cy="56" r="44" stroke="currentColor" strokeWidth="10" fill="transparent" className="text-slate-200/50 transition-colors" />
                                            <circle cx="56" cy="56" r="44" stroke={color} strokeWidth="10" fill="transparent" strokeDasharray={2 * Math.PI * 44} strokeDashoffset={(2 * Math.PI * 44) - (m.hit_rate / 100) * (2 * Math.PI * 44)} strokeLinecap="round" className="transition-all duration-1000 ease-out" />
                                        </svg>
                                        <span className={classNames("absolute text-lg xl:text-xl font-black font-mono tracking-tighter transition-colors", textColor)}>{m.hit_rate}%</span>
                                    </div>
                                    <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">Hit Rate</span>
                                </div>
                                <div className="h-10 w-px bg-[var(--theme-border)] transition-colors shrink-0"></div>
                                <div className="relative flex items-center justify-center flex-col gap-1.5">
                                    <div className="relative flex items-center justify-center">
                                        <svg viewBox="0 0 112 112" className="w-24 h-24 xl:w-28 xl:h-28 transform -rotate-90">
                                            <circle cx="56" cy="56" r="44" stroke="currentColor" strokeWidth="10" fill="transparent" className="text-slate-200/50 transition-colors" />
                                            <circle cx="56" cy="56" r="44" stroke={color} strokeWidth="10" fill="transparent" strokeDasharray={2 * Math.PI * 44} strokeDashoffset={(2 * Math.PI * 44) - (m.weight / 100) * (2 * Math.PI * 44)} strokeLinecap="round" className="transition-all duration-1000 ease-out" opacity="0.6" />
                                        </svg>
                                        <span className="absolute text-lg xl:text-xl font-black font-mono text-[var(--theme-text)] opacity-50 tracking-tighter transition-colors">{m.weight}%</span>
                                    </div>
                                    <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">Weight</span>
                                </div>
                            </div>

                            <div className="w-full pt-4 border-t border-[var(--theme-border)]/50 flex flex-col items-center gap-1">
                                <p className={classNames("text-[10px] font-black uppercase tracking-widest text-center transition-colors", m.hit_rate >= 70 ? "text-emerald-600" : (m.hit_rate >= 50 ? "text-indigo-600" : "text-amber-600"))}>
                                    {m.hit_rate >= 70 ? "High Reliability" : (m.hit_rate >= 50 ? "Stable Performance" : "Calibration Required")}
                                </p>
                                <span className="text-[10px] text-slate-400 font-mono font-bold text-center transition-colors">
                                    ≥58점 기준 · 성공 {m.wins ?? 0}/{m.picked ?? 0}건
                                </span>
                            </div>
                        </div>
                    );
                })}
            </div>

            {reviewData.modelPerformance?.length > 0 && reviewData.modelPerformance[0].tuning_reason && (
                <div className="bg-indigo-600/10 border border-indigo-500/20 rounded-2xl lg:rounded-3xl p-5 lg:p-6 flex items-start gap-4 shadow-inner">
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/20 flex items-center justify-center shrink-0 border border-indigo-500/30">
                        <Sparkles className="text-indigo-600" size={22} />
                    </div>
                    <div>
                        <h4 className="text-indigo-600 font-black text-xs uppercase tracking-widest mb-1 flex items-center gap-2">
                            AI Model Tuning Strategy <span className="text-[10px] text-slate-500 font-normal normal-case italic">(Sunday 21:00 Updated)</span>
                        </h4>
                        <p className="text-[var(--theme-text)] text-xs lg:text-sm leading-relaxed font-black">
                            {reviewData.modelPerformance[0].tuning_reason}
                        </p>
                    </div>
                </div>
            )}

            <div className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-2xl lg:rounded-3xl p-5 lg:p-8 shadow-2xl flex flex-col gap-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--theme-border)] pb-4">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
                            <CheckCircle2 className="text-emerald-500" size={22} />
                        </div>
                        <div>
                            <h3 className="text-[var(--theme-text)] font-black text-lg uppercase tracking-tighter">AI 사후 복기 리포트</h3>
                            <p className="text-[10px] text-slate-500 font-mono italic">
                                Showing {Math.min(reviewLimit, filteredPast.length)} / {filteredPast.length} validated picks (T+2)
                            </p>
                        </div>
                    </div>

                    {/* 필터 바 */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        {[{ v: 0, l: '전체점수' }, { v: 65, l: '65점↑' }, { v: 70, l: '70점↑' }].map(f => (
                            <button
                                key={f.v}
                                onClick={() => setReviewMinScore(f.v)}
                                className={classNames(
                                    'px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all',
                                    reviewMinScore === f.v ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                                )}
                            >
                                {f.l}
                            </button>
                        ))}
                        <span className="w-px h-4 bg-slate-700 mx-0.5 hidden sm:inline-block" />
                        {[{ v: 'ALL', l: '전체' }, { v: 'SUCCESS', l: 'SUCCESS' }, { v: 'FAIL', l: 'FAIL' }].map(f => (
                            <button
                                key={f.v}
                                onClick={() => setReviewResultFilter(f.v)}
                                className={classNames(
                                    'px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all',
                                    reviewResultFilter === f.v
                                        ? (f.v === 'SUCCESS' ? 'bg-rose-600 border-rose-600 text-white' : f.v === 'FAIL' ? 'bg-blue-600 border-blue-600 text-white' : 'bg-slate-600 border-slate-500 text-white')
                                        : 'bg-[var(--theme-bg)] border-[var(--theme-border)] text-slate-400'
                                )}
                            >
                                {f.l}
                            </button>
                        ))}
                        <span className="w-px h-4 bg-slate-700 mx-0.5 hidden sm:inline-block" />
                        <select
                            value={reviewSort}
                            onChange={e => setReviewSort(e.target.value)}
                            className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-lg px-2 py-1 text-[10px] font-black text-[var(--theme-text)] focus:outline-none"
                        >
                            <option value="date">최신순</option>
                            <option value="ret_desc">수익률 높은순</option>
                            <option value="ret_asc">수익률 낮은순</option>
                        </select>
                    </div>
                </div>
                
                <div className="space-y-2.5">
                    {filteredPast.length > 0 ? filteredPast.slice(0, reviewLimit).map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3.5 bg-[var(--theme-bg)]/50 rounded-xl border border-[var(--theme-border)] hover:border-indigo-500/30 transition-all group shadow-inner">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="text-[10px] font-black text-slate-500 bg-[var(--theme-header)] px-2.5 py-1 rounded-lg border border-[var(--theme-border)] shadow-sm group-hover:text-indigo-400 shrink-0">{item.date}</div>
                                <div className="cursor-pointer group/stockname min-w-0" onClick={() => navigate(`/stock/${item.stock_code}`, { state: { stockName: item.stock_name, fromLabel: '넥스트리더스' } })}>
                                    <div className="text-sm lg:text-base font-black text-[var(--theme-text)] mb-0.5 group-hover/stockname:text-indigo-400 transition-colors flex items-center gap-1.5 truncate">
                                        {item.stock_name}
                                        {item.is_top10 === 'Y' && (
                                            <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">TOP10</span>
                                        )}
                                        <ArrowUpRight size={14} className="opacity-0 group-hover/stockname:opacity-100 transition-opacity shrink-0" />
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className={classNames(
                                            "text-[9px] font-black font-mono px-1.5 py-0.5 rounded border uppercase",
                                            item._score >= 70 ? "text-rose-400 bg-rose-500/10 border-rose-500/20"
                                            : item._score >= 65 ? "text-amber-400 bg-amber-500/10 border-amber-500/20"
                                            : "text-[var(--theme-point)] bg-[var(--theme-point)]/10 border-[var(--theme-point)]/20"
                                        )}>
                                            Score {item._score.toFixed(1)}
                                        </span>
                                    </div>
                                </div>
                            </div>
                            <div className="flex items-center gap-3 lg:gap-8 shrink-0">
                                <div className="text-right hidden md:block">
                                    <div className="text-[9px] text-slate-500 uppercase font-black mb-0.5">Price Trajectory</div>
                                    <div className="text-xs text-[var(--theme-text)] font-black flex items-center gap-1.5 bg-[var(--theme-header)] px-2 py-1 rounded-lg border border-[var(--theme-border)] shadow-sm">
                                        <span>{Number(item.price_at_recom || 0).toLocaleString()}</span>
                                        <ArrowUpRight size={12} className="text-slate-400" />
                                        <span>{Number(item.price_after_3d || 0).toLocaleString()}</span>
                                    </div>
                                </div>
                                <div className="text-right w-24">
                                    <div className={classNames("text-base lg:text-lg font-black flex items-center justify-end gap-0.5 tracking-tighter font-mono", 
                                        item._ret >= 0 ? 'text-rose-400' : 'text-blue-400'
                                    )}>
                                        {item._ret >= 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
                                        {item._ret >= 0 ? '+' : ''}{item._ret.toFixed(2)}%
                                    </div>
                                    <div className={classNames("text-[10px] font-black uppercase px-2 py-0.5 rounded inline-block mt-0.5", 
                                        item.hit_result === 'SUCCESS' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' : 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                                    )}>{item.hit_result}</div>
                                </div>
                            </div>
                        </div>
                    )) : (
                        <div className="py-16 flex flex-col items-center text-center gap-3">
                            <Activity className="text-slate-700 animate-pulse" size={40} />
                            <p className="text-slate-500 text-xs font-bold uppercase tracking-widest">조건에 해당하는 검증 데이터가 없습니다.</p>
                        </div>
                    )}
                </div>

                {filteredPast.length > reviewLimit && (
                    <button
                        onClick={() => setReviewLimit(l => l + 30)}
                        className="w-full py-2.5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] text-xs font-black text-slate-400 hover:text-[var(--theme-text)] hover:border-indigo-500/40 transition-all"
                    >
                        더 보기 ({filteredPast.length - reviewLimit}건 남음)
                    </button>
                )}
            </div>

            <div className="bg-indigo-600/10 border border-indigo-500/20 rounded-2xl lg:rounded-3xl p-5 lg:p-6 flex items-start gap-4 shadow-inner">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/20 flex items-center justify-center shrink-0 border border-indigo-500/30">
                    <Brain className="text-indigo-400" size={22} />
                </div>
                <div>
                    <h4 className="text-indigo-600 font-black text-xs uppercase tracking-widest mb-1 flex items-center gap-2">
                        AI Performance Insight <Sparkles size={14} className="animate-pulse" />
                    </h4>
                    <p className="text-[var(--theme-text)] text-xs lg:text-sm leading-relaxed font-bold">
                        {reviewData.modelPerformance.length > 0 && reviewData.modelPerformance.some(m => m.hit_rate > 0)
                            ? `현재 ${reviewData.modelPerformance.reduce((prev, curr) => prev.hit_rate > curr.hit_rate ? prev : curr).model_name} 모델이 가장 높은 적중률을 보이고 있습니다. 매주 일요일 21:00 Rank IC 기반으로 가중치가 자동 최적화됩니다.`
                            : "시계열 데이터가 축적됨에 따라 AI 모델별 강점과 약점을 스스로 분석하여 인사이트를 제공합니다."}
                    </p>
                </div>
            </div>
        </div>
        );
    };

    const renderReasonHelp = () => (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsReasonHelpOpen(false)}></div>
            <div className="relative w-full max-w-lg bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] rounded-3xl shadow-2xl overflow-hidden p-6 animate-in zoom-in-95 duration-200">
                <div className="flex justify-between items-center mb-6 transition-colors">
                    <h3 className="text-lg font-black text-[var(--theme-text)] flex items-center gap-2 transition-colors"><Brain className="text-indigo-600" size={20} /> AI 분석 키워드 가이드</h3>
                    <button onClick={() => setIsReasonHelpOpen(false)} className="p-1.5 bg-[var(--theme-bg)] rounded-full text-slate-500 hover:text-[var(--theme-text)] transition-colors"><X size={18} /></button>
                </div>
                <div className="space-y-4 max-h-[60vh] overflow-y-auto custom-scrollbar-thin pr-2 transition-colors">
                    <section className="transition-colors">
                        <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 px-1 transition-colors">📊 기술적 분석 (퀀트 & 국면)</h4>
                        <div className="grid grid-cols-1 gap-2 transition-colors">
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-emerald-500/30 flex justify-between items-center shadow-lg shadow-emerald-500/5 transition-colors">
                                <span className="text-xs font-black text-emerald-600">RSI바닥탈출</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">RSI 35 이하 침체권에서 반등 시작 (가산점 +20)</span>
                            </div>
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-blue-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-blue-600">과매도진입</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">RSI 30 이하 역사적 저점 도달 (가산점 +10)</span>
                            </div>
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-[var(--theme-border)] transition-colors duration-500 flex justify-between items-center">
                                <span className="text-xs font-black text-[var(--theme-text)] transition-colors">이평선수렴</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">5일/20일선 간격 2% 이내 밀착 (가산점 +10)</span>
                            </div>
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-[var(--theme-border)] transition-colors duration-500 flex justify-between items-center">
                                <span className="text-xs font-black text-[var(--theme-text)] transition-colors">추세안정</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">RSI 35~55 구간의 건강한 상승 초입</span>
                            </div>
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-[var(--theme-border)] transition-colors duration-500 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-[var(--theme-text)] transition-colors">골든크로스</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">5일선이 20일선을 상향 돌파 (단기 · 가산점 +10)</span>
                            </div>
                            <div className="bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/30 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-emerald-600">중기골크</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">20일선이 60일선을 상향 돌파 (중기 추세전환 · +12)</span>
                            </div>
                            <div className="bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-emerald-600">완전정배열</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">5일선 &gt; 20일선 &gt; 60일선 상승 추세 (+6)</span>
                            </div>
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-[var(--theme-border)] transition-colors duration-500 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-[var(--theme-text)] transition-colors">거래량폭발</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">전일 대비 거래량 2.5배 이상 급증 (가산점 +15)</span>
                            </div>
                            <div className="bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-emerald-600">돌파초입</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">역배열이지만 거래량 1.8배↑ 양봉 5일선 돌파 (면제 +5)</span>
                            </div>
                            <div className="bg-rose-500/10 p-3 rounded-xl border border-rose-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-rose-600">역배열감점</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">5일선 &lt; 20일선 하락 추세 (감점 -10)</span>
                            </div>
                            <div className="bg-amber-500/10 p-3 rounded-xl border border-amber-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-amber-600">하락진행</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">현재가가 5일선·전일가 동시 하회 (감점 -5)</span>
                            </div>
                        </div>
                    </section>
                    <section className="transition-colors">
                        <h4 className="text-[10px] font-black text-orange-600 uppercase tracking-widest mb-2 px-1 transition-colors">🔥 스마트머니 (수급 등급)</h4>
                        <div className="grid grid-cols-1 gap-2 transition-colors">
                            <div className="bg-orange-500/10 p-3 rounded-xl border border-orange-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-orange-600">🔥메가스마트머니</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">100억 유입 또는 비중 15% 돌파 (S급)</span>
                            </div>
                            <div className="bg-orange-500/10 p-3 rounded-xl border border-orange-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-orange-600">스마트수급폭발</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">50억 유입 또는 비중 10% 돌파 (A급)</span>
                            </div>
                            <div className="bg-orange-500/10 p-3 rounded-xl border border-orange-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-orange-600">스마트머니유입</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">20억 유입 또는 비중 5% 돌파 (B급)</span>
                            </div>
                            <div className="bg-orange-500/10 p-3 rounded-xl border border-orange-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-orange-600">수급강화</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">전일 대비 프로그램 순매수세가 강화된 국면</span>
                            </div>
                            <div className="bg-fuchsia-500/10 p-3 rounded-xl border border-fuchsia-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-fuchsia-600">💎외인기관쌍끌이</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">외인·기관 동시 순매수 + 개인 매도 (강한 수급)</span>
                            </div>
                            <div className="bg-violet-500/10 p-3 rounded-xl border border-violet-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-violet-600">메이저양매수</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">외인·기관 동시 순매수 유입 (가점 부여)</span>
                            </div>
                        </div>
                    </section>
                    <section className="transition-colors">
                        <h4 className="text-[10px] font-black text-cyan-600 uppercase tracking-widest mb-2 px-1 transition-colors">⚔️ 공매도 & 숏스퀴즈</h4>
                        <div className="grid grid-cols-1 gap-2 transition-colors">
                            <div className="bg-cyan-500/10 p-3 rounded-xl border border-cyan-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-cyan-600">숏스퀴즈임박</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">현재가가 공매도 평단가 상향 돌파</span>
                            </div>
                            <div className="bg-cyan-500/10 p-3 rounded-xl border border-cyan-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-cyan-600">공매도항복</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">공매도 공격 중단 및 숏커버링 감지</span>
                            </div>
                            <div className="bg-cyan-500/10 p-3 rounded-xl border border-cyan-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-cyan-600">고농축공매도</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">누적 공매도 비중 10% 이상의 폭발 대기주</span>
                            </div>
                        </div>
                    </section>
                    <section className="transition-colors">
                        <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 px-1 transition-colors">💰 실적 분석 (펀더멘털)</h4>
                        <div className="grid grid-cols-1 gap-2 transition-colors">
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-emerald-500/10 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-emerald-600 transition-colors">고수익</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">영업이익률 10% 초과 우량 실적 기업</span>
                            </div>
                            <div className="bg-[var(--theme-bg)] transition-colors duration-500/50 p-3 rounded-xl border border-emerald-500/10 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-emerald-600 transition-colors">고성장</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">ROE 15% 초과 초고속 성장 기업</span>
                            </div>
                        </div>
                    </section>
                    <section className="transition-colors">
                        <h4 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest mb-2 px-1 transition-colors">🌊 수급 에너지 (OBV)</h4>
                        <div className="grid grid-cols-1 gap-2 transition-colors">
                            <div className="bg-indigo-500/10 p-3 rounded-xl border border-indigo-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-indigo-600">💎OBV매집포착</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">일봉 마감 기준 OBV 직전 고점 돌파 (가점 +5)</span>
                            </div>
                            <div className="bg-indigo-500/10 p-3 rounded-xl border border-indigo-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-indigo-600">💎OBV잠행매집</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">5거래일 주가 횡보/하락(≤+1.5%) 중 OBV 상승 다이버전스 (+5)</span>
                            </div>
                        </div>
                    </section>
                    <section className="transition-colors">
                        <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 px-1 transition-colors">⚠️ 과열 및 리스크 (RSI)</h4>
                        <div className="grid grid-cols-1 gap-2 transition-colors">
                            <div className="bg-rose-500/10 p-3 rounded-xl border border-rose-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-rose-600">⚠️심각과열</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">RSI 75 이상 단기 급등 (점수 -30% 삭감 · 제외)</span>
                            </div>
                            <div className="bg-orange-500/10 p-3 rounded-xl border border-orange-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-orange-600">⚠️고점경계</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">RSI 65~75 구간 진입 (점수 -10% 삭감)</span>
                            </div>
                            <div className="bg-amber-500/10 p-3 rounded-xl border border-amber-500/20 flex justify-between items-center transition-colors">
                                <span className="text-xs font-black text-amber-600">⚠️추세주의</span>
                                <span className="text-[10px] text-[var(--theme-text)] opacity-70 text-right font-bold transition-colors">RSI 60~65 구간 진입 (점수 -4% 삭감)</span>
                            </div>
                        </div>
                    </section>
                </div>
            </div>
        </div>
    );

    return (
        <div className="flex-1 w-full min-w-0 max-w-full bg-[var(--theme-bg)] transition-colors duration-500 pt-2 px-1 lg:pt-6 lg:px-6 h-full overflow-y-auto custom-scrollbar flex flex-col gap-2 lg:gap-4 relative pb-12 font-sans">
            <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0 px-1 transition-colors">
                <div className="flex items-center gap-3 transition-colors">
                    <div className="p-1.5 lg:p-2 bg-indigo-600/20 rounded-xl border border-indigo-500/30 transition-colors"><Award className="text-[var(--theme-point)]" size={20} /></div>
                    <div><h1 className="text-base lg:text-2xl font-black text-[var(--theme-text)] tracking-tight uppercase italic flex items-center gap-1.5 transition-colors">Next Leaders <span className="text-[var(--theme-point)] not-italic font-sans">AI</span></h1><p className="text-slate-500 text-[9px] lg:text-[10px] font-black uppercase tracking-widest mt-0.5 transition-colors">Daily Turn-around Briefing</p></div>
                </div>
                <div className="flex items-center justify-end gap-2 w-full lg:w-auto pr-1 transition-colors">
                    <div className="relative w-[130px] lg:w-[160px] shrink-0 transition-colors"><Calendar className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" size={14} /><input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} className="w-full bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] text-[var(--theme-text)] text-[11px] lg:text-sm rounded-xl pl-8 pr-1 py-1.5 lg:py-2.5 focus:ring-2 focus:ring-[var(--theme-point)]/50 outline-none cursor-pointer font-black tracking-tighter" /></div>
                    <button onClick={downloadExcel} className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 lg:py-2.5 rounded-xl font-black text-[10px] lg:text-sm flex items-center gap-1 shadow-lg shrink-0 transition-colors active:scale-95"><Download size={14} /> EXCEL</button>
                </div>
            </header>

            <div className="flex justify-end lg:mt-[-8px] shrink-0 transition-colors">
                <div className="flex bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 p-1 rounded-xl w-full lg:w-fit shadow-xl transition-colors">
                    <button onClick={() => setActiveTab('ranking')} className={classNames("flex-1 lg:flex-none px-4 py-1.5 rounded-lg text-[10px] font-black transition-all flex items-center justify-center gap-2 transition-colors", activeTab === 'ranking' ? "bg-[var(--theme-point)] text-white shadow-lg shadow-[var(--theme-point)]/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><TrendingUp size={12} /> RANKING</button>
                    <button onClick={() => setActiveTab('live')} className={classNames("flex-1 lg:flex-none px-4 py-1.5 rounded-lg text-[10px] font-black transition-all flex items-center justify-center gap-2 transition-colors", activeTab === 'live' ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><Target size={12} /> 매수 후보 모니터</button>
                    <button onClick={() => setActiveTab('review')} className={classNames("flex-1 lg:flex-none px-4 py-1.5 rounded-lg text-[10px] font-black transition-all flex items-center justify-center gap-2 transition-colors", activeTab === 'review' ? "bg-rose-600 text-white shadow-lg shadow-rose-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}><Brain size={12} /> AI REVIEW</button>
                </div>
            </div>

            {activeTab === 'ranking' ? renderRankingTab() : (activeTab === 'live' ? renderLiveTab() : renderReviewTab())}

            {isHelpModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200">
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsHelpModalOpen(false)}></div>
                    <div className="relative w-full max-w-lg bg-[var(--theme-header)] transition-colors duration-500 border border-indigo-500/30 rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="p-6 border-b border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] flex justify-between items-center text-[var(--theme-text)]"><h3 className="text-lg font-black uppercase italic flex items-center gap-2 transition-colors"><Info className="text-[var(--theme-point)]" size={20} /> AI Breakdown Guide</h3><button onClick={() => setIsHelpModalOpen(false)} className="p-2 hover:bg-[var(--theme-bg)] rounded-full transition-colors"><X size={20}/></button></div>
                        <div className="p-8 space-y-6">
                            <div className="flex gap-4 transition-colors">
                                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center shrink-0 font-black text-rose-600 transition-colors">Q</div>
                                <div className="transition-colors"><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 uppercase transition-colors">Algorithm (Q-Score)</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">RSI 과매도 탈출, 이동평균선 수렴, 거래량 스파이크 등 4가지 핵심 기술적 지표를 결합한 수학적 바닥 탐지 엔진입니다.</p></div>
                            </div>
                            <div className="flex gap-4 transition-colors">
                                <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center shrink-0 font-black text-indigo-600 transition-colors">L</div>
                                <div className="transition-colors"><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 uppercase transition-colors">LSTM (Trend Analysis)</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">딥러닝 모델이 지난 5일간의 수급 맥락을 분석합니다. 서서히 매집이 이루어지는 '건강한 상승 추세'를 잡아내는 마법사입니다.</p></div>
                            </div>
                            <div className="flex gap-4 transition-colors">
                                <div className="w-10 h-10 rounded-xl bg-pink-500/20 border border-pink-500/30 flex items-center justify-center shrink-0 font-black text-pink-600 transition-colors">T</div>
                                <div className="transition-colors"><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 uppercase transition-colors">TCN (Volatility Hunt)</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">순간적인 거래량 폭발과 미세한 패턴 변화를 포착하는 수색대입니다. 바닥에서 갑자기 머리를 드는 급격한 에너지 변화에 민감합니다.</p></div>
                            </div>
                            <div className="flex gap-4 transition-colors">
                                <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center shrink-0 font-black text-cyan-600 transition-colors">X</div>
                                <div className="transition-colors"><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 uppercase transition-colors">XGBoost (Statistical Verdict)</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">과거 수만 개의 성공/실패 사례를 학습한 냉철한 통계학자입니다. 모든 지표를 종합하여 현재 시장에서의 '성공 확률' 최종 판정.</p></div>
                            </div>
                            <div className="flex gap-4 transition-colors">
                                <div className="w-10 h-10 rounded-xl bg-violet-500/20 border border-violet-500/30 flex items-center justify-center shrink-0 font-black text-violet-500 transition-colors">P</div>
                                <div className="transition-colors"><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 uppercase transition-colors">PatchTST (20D Transformer)</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">최근 20거래일 데이터를 5일 패치 단위로 묶어 어텐션으로 분석합니다. 중기 파동과 20일선 추세 전환을 포착하는 Transformer 엔진입니다.</p></div>
                            </div>
                            <div className="flex gap-4 transition-colors">
                                <div className="w-10 h-10 rounded-xl bg-orange-500/20 border border-orange-500/30 flex items-center justify-center shrink-0 font-black text-orange-600 transition-colors">S</div>
                                <div className="transition-colors"><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 uppercase transition-colors">Smart Money (S-Power)</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">프로그램 매집 강도와 공매도 세력의 항복(숏스퀴즈) 에너지를 정밀 측정합니다. 세력이 대놓고 개입한 종목을 찾아내는 특급 엔진입니다.</p></div>
                            </div>
                        </div>
                        <div className="p-6 bg-[var(--theme-bg)] border-t border-[var(--theme-border)] transition-colors duration-500">
                            {(() => {
                                const formulaMap = {
                                    STABLE: { label: '보수적 분석 (STABLE)', q: '0.50', ai: '0.30', s: '0.20' },
                                    NEUTRAL: { label: '중립형 (NEUTRAL)', q: '0.40', ai: '0.40', s: '0.20' },
                                    AGGRESSIVE: { label: '기회 포착 (AGGRESSIVE)', q: '0.30', ai: '0.50', s: '0.20' },
                                    DEEP_AI: { label: 'AI 주도형 (DEEP_AI)', q: '0.25', ai: '0.55', s: '0.20' },
                                    BALANCED: { label: '균형 분석 (BALANCED)', q: '0.35', ai: '0.45', s: '0.20' },
                                };
                                const f = formulaMap[aiStrategyMode] || formulaMap.BALANCED;
                                const getW = (m, def) => {
                                    const found = (reviewData.modelPerformance || []).find(x => String(x.model_name).toUpperCase() === m);
                                    return found && found.weight != null ? Math.round(Number(found.weight)) : def;
                                };
                                return (
                                    <>
                                        <div className="bg-[var(--theme-point)]/10 border border-[var(--theme-point)]/20 rounded-2xl p-4 mb-3 text-left transition-colors">
                                            <h4 className="text-[var(--theme-point)] font-black text-[10px] uppercase tracking-widest mb-2 flex items-center gap-2 transition-colors">
                                                <Activity size={14} /> {f.label} Total Score Formula (데이터 수집에서 변경 가능)
                                            </h4>
                                            <p className="text-[var(--theme-text)] text-sm font-black tracking-tight transition-colors">
                                                Total = (Q × {f.q}) + (AI Ensemble × {f.ai}) + (SmartMoney × {f.s})
                                            </p>
                                            <p className="text-slate-500 text-[10px] mt-1 font-bold leading-relaxed transition-colors">
                                                AI 앙상블은 LSTM({getW('LSTM', 20)}%), TCN({getW('TCN', 10)}%), PatchTST({getW('PATCHTST', 35)}%), XGBoost({getW('XGB', 35)}%)의 비중으로 결합되어 최종 지능형 점수를 도출합니다.
                                            </p>
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 text-left">
                                            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-2.5">
                                                <div className="text-[10px] font-black text-slate-400">60 ~ 64점</div>
                                                <div className="text-[11px] font-black text-[var(--theme-text)] mt-0.5">관심 후보</div>
                                            </div>
                                            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-2.5">
                                                <div className="text-[10px] font-black text-emerald-500">65 ~ 69점</div>
                                                <div className="text-[11px] font-black text-emerald-600 mt-0.5">실전 매수 후보</div>
                                            </div>
                                            <div className="bg-indigo-500/10 border border-indigo-500/30 rounded-xl p-2.5">
                                                <div className="text-[10px] font-black text-indigo-500">70 ~ 74점</div>
                                                <div className="text-[11px] font-black text-indigo-600 mt-0.5">S급 강력 시그널</div>
                                            </div>
                                            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-2.5">
                                                <div className="text-[10px] font-black text-amber-500">75점↑</div>
                                                <div className="text-[11px] font-black text-amber-600 mt-0.5">초희귀 대장주</div>
                                            </div>
                                        </div>
                                    </>
                                );
                            })()}
                            <button onClick={() => setIsHelpModalOpen(false)} className="w-full py-3 bg-[var(--theme-point)] text-white font-black rounded-xl hover:bg-[var(--theme-point)]/80 transition-all shadow-lg shadow-[var(--theme-point)]/20 active:scale-95 transition-colors">이해했습니다</button>
                        </div>
                    </div>
                </div>
            )}

            {isFeedbackHelpOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200">
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsFeedbackHelpOpen(false)}></div>
                    <div className="relative w-full max-w-md bg-[var(--theme-header)] transition-colors duration-500 border border-slate-700 rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="p-6 border-b border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] flex justify-between items-center text-[var(--theme-text)]"><h3 className="text-lg font-black uppercase italic flex items-center gap-2 transition-colors"><Brain className="text-rose-600" size={20} /> AI Feedback Guide</h3><button onClick={() => setIsFeedbackHelpOpen(false)} className="p-2 hover:bg-[var(--theme-bg)] rounded-full transition-colors"><X size={20}/></button></div>
                        <div className="p-8 space-y-5 transition-colors">
                            {[ 
                                { icon: <ThumbsUp className="text-emerald-600" />, title: '성공 / 매집', desc: '상승 적중 또는 매집 포착. 차기 분석 시 가산점(+5) 부여.' },
                                { icon: <ThumbsDown className="text-rose-600" />, title: '실패', desc: '의도와 다르게 하락. 차기 분석 시 강력 감점(-15) 및 오답 학습.' },
                                { icon: <Ghost className="text-slate-500" />, title: '노이즈', desc: '가짜 신호. 차기 분석 시 감점(-10) 처리.' },
                                { icon: <CloudRain className="text-amber-600" />, title: '시황', desc: '외부 변수(전쟁 등) 영향. AI 재학습 데이터에서 제외.' }
                            ].map((m, i) => (
                                <div key={i} className="flex gap-4 transition-colors"><div className="w-10 h-10 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)] flex items-center justify-center shrink-0 shadow-sm">{m.icon}</div><div><h4 className="text-[var(--theme-text)] font-black text-sm mb-1 transition-colors">{m.title}</h4><p className="text-slate-500 text-xs font-bold leading-relaxed transition-colors">{m.desc}</p></div></div>
                            ))}
                        </div>
                        <div className="p-6 bg-[var(--theme-bg)] border-t border-[var(--theme-border)] transition-colors duration-500"><button onClick={() => setIsFeedbackHelpOpen(false)} className="w-full py-3 bg-rose-600 text-white font-black rounded-xl shadow-lg active:scale-95 transition-colors">확인 완료</button></div>
                    </div>
                </div>
            )}
            {isReasonHelpOpen && renderReasonHelp()}
        </div>
    );
};

export default NextLeaderDashboard;
