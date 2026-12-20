import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ArrowLeft, Sparkles, RefreshCw, TrendingUp, TrendingDown,
    Clock, Tag, BarChart3, Layers, Activity
} from 'lucide-react';
import { fetchMarketInsightDetail, refreshMarketInsight } from '../api/stockApi';
import classNames from 'classnames';

const renderHighlightText = (str) => {
    if (!str) return null;
    const parts = str.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <strong key={i} className="font-bold text-[var(--theme-point)]">
                    {part.slice(2, -2)}
                </strong>
            );
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
    });
};

const parseInsightPoints = (text) => {
    if (!text) return [];
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    return lines.map((line, idx) => {
        const m = line.match(/^(\d+)\.\s*(.*)$/);
        if (m) return { num: m[1], body: m[2] };
        return { num: String(idx + 1), body: line };
    });
};

const SentimentGauge = ({ score = 50, label = '중립·관망', code = 'NEUTRAL' }) => {
    const clamped = Math.max(0, Math.min(100, Number(score) || 50));
    const radius = 64;
    const circumference = Math.PI * radius;
    const dashOffset = circumference * (1 - clamped / 100);

    const strokeColor =
        code === 'BULLISH' ? '#10b981' : code === 'BEARISH' ? '#f43f5e' : '#6366f1';

    return (
        <div className="flex flex-col items-center justify-center py-2">
            <svg viewBox="0 0 160 95" className="w-48 h-28 overflow-visible">
                <path
                    d="M 16 82 A 64 64 0 0 1 144 82"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="12"
                    strokeLinecap="round"
                    className="text-slate-700/40"
                />
                <path
                    d="M 16 82 A 64 64 0 0 1 144 82"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    style={{ transition: 'stroke-dashoffset 0.8s ease' }}
                />
                <text
                    x="80"
                    y="66"
                    textAnchor="middle"
                    className="fill-[var(--theme-text)] text-2xl font-bold"
                    style={{ fontSize: '24px', fontWeight: 700 }}
                >
                    {clamped}
                </text>
                <text
                    x="80"
                    y="84"
                    textAnchor="middle"
                    className="fill-slate-400"
                    style={{ fontSize: '11px', fontWeight: 600 }}
                >
                    {label}
                </text>
            </svg>
        </div>
    );
};

const AiInsightDetail = () => {
    const navigate = useNavigate();
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const loadDetail = useCallback(async () => {
        setLoading(true);
        try {
            const data = await fetchMarketInsightDetail();
            if (data) setDetail(data);
        } catch (e) {
            console.error('Failed to fetch insight detail', e);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadDetail();
    }, [loadDetail]);

    const handleRefresh = async () => {
        if (refreshing) return;
        setRefreshing(true);
        try {
            await refreshMarketInsight();
            await loadDetail();
        } finally {
            setRefreshing(false);
        }
    };

    const sentiment = detail?.sentiment || { score: 50, code: 'NEUTRAL', label: '중립·관망' };
    const breadth = detail?.breadth || { rising_count: 0, falling_count: 0, steady_count: 0 };
    const topIndustries = detail?.topIndustries || [];
    const bottomIndustries = detail?.bottomIndustries || [];
    const keywords = detail?.keywords || [];
    const history = detail?.history || [];
    const points = parseInsightPoints(detail?.insightText);

    const heroImage =
        sentiment.code === 'BULLISH'
            ? '/images/insight/insight_hero_bull.jpg'
            : '/images/insight/insight_hero_macro.jpg';

    const totalBreadth =
        (Number(breadth.rising_count) || 0) +
        (Number(breadth.falling_count) || 0) +
        (Number(breadth.steady_count) || 0);
    const risingPct = totalBreadth > 0 ? Math.round((breadth.rising_count / totalBreadth) * 100) : 50;
    const fallingPct = totalBreadth > 0 ? Math.round((breadth.falling_count / totalBreadth) * 100) : 50;

    const maxAbsRate = Math.max(
        1,
        ...topIndustries.map(i => Math.abs(Number(i.change_rate) || 0)),
        ...bottomIndustries.map(i => Math.abs(Number(i.change_rate) || 0))
    );

    return (
        <div className="h-full overflow-y-auto custom-scrollbar bg-[var(--theme-bg)] text-[var(--theme-text)]">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-6">

                {/* 상단 히어로 배너 */}
                <div className="relative rounded-2xl overflow-hidden border border-[var(--theme-border)] shadow-2xl min-h-[210px] sm:min-h-[240px] flex flex-col justify-between">
                    <img
                        src={heroImage}
                        alt="AI Market Intelligence"
                        className="absolute inset-0 w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/80 to-slate-950/40" />

                    <div className="relative p-4 sm:p-6 flex items-center justify-between gap-3">
                        <button
                            onClick={() => navigate('/')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-slate-700/70 text-xs font-semibold text-slate-200 transition-colors"
                        >
                            <ArrowLeft size={14} />
                            대시보드
                        </button>
                        <button
                            onClick={handleRefresh}
                            disabled={refreshing}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-xs font-semibold text-white shadow-lg transition-all"
                        >
                            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
                            {refreshing ? 'AI 분석 생성 중...' : 'AI 브리핑 새로고침'}
                        </button>
                    </div>

                    <div className="relative px-4 sm:px-6 pb-5 sm:pb-6 space-y-2.5 max-w-2xl">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/30">
                                <Sparkles size={12} />
                                AI Market Intelligence
                            </span>
                            <span
                                className={classNames(
                                    'px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                                    sentiment.code === 'BULLISH'
                                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                                        : sentiment.code === 'BEARISH'
                                        ? 'bg-rose-500/20 text-rose-300 border-rose-400/30'
                                        : 'bg-indigo-500/20 text-indigo-300 border-indigo-400/30'
                                )}
                            >
                                시장 톤: {sentiment.label} ({sentiment.score}점)
                            </span>
                            {detail?.updatedAt && (
                                <span className="inline-flex items-center gap-1 text-[11px] text-slate-300/80">
                                    <Clock size={11} />
                                    {detail.updatedAt} 기준
                                </span>
                            )}
                        </div>
                        <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                            오늘의 AI 시장 브리핑 & 업종 모멘텀 리포트
                        </h1>
                        <p className="text-xs sm:text-sm text-slate-300/90 leading-relaxed">
                            최신 뉴스 헤드라인과 업종별 등락·AI 수급 스코어를 결합해 시장 흐름을 입체적으로 요약합니다.
                        </p>
                    </div>
                </div>

                {loading && !detail ? (
                    <div className="py-16 text-center text-sm text-slate-400">
                        AI 시장 리포트를 불러오는 중입니다...
                    </div>
                ) : (
                    <>
                        {/* 핵심 브리핑 카드 */}
                        <section className="space-y-3">
                            <div className="flex items-center justify-between">
                                <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
                                    <Layers size={16} className="text-[var(--theme-point)]" />
                                    핵심 시황 포인트
                                </h2>
                                <div className="hidden sm:flex flex-wrap gap-1.5">
                                    {keywords.slice(0, 5).map((kw, idx) => (
                                        <span
                                            key={idx}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--theme-header)] border border-[var(--theme-border)] text-slate-400"
                                        >
                                            <Tag size={10} />
                                            {kw}
                                        </span>
                                    ))}
                                </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                                {points.map((pt, idx) => (
                                    <div
                                        key={idx}
                                        className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 flex items-start gap-3 shadow-sm hover:border-[var(--theme-point)]/40 transition-colors"
                                    >
                                        <div className="w-7 h-7 rounded-lg bg-[var(--theme-point)]/15 text-[var(--theme-point)] font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                                            {pt.num}
                                        </div>
                                        <p className="text-sm text-[var(--theme-text)]/90 font-medium leading-relaxed">
                                            {renderHighlightText(pt.body)}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        </section>

                        {/* 시장 심리 게이지 + 업종 등락 차트 */}
                        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                            {/* 좌측: 시장 심리 & 등락 비율 */}
                            <div className="lg:col-span-4 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-5 flex flex-col justify-between shadow-sm">
                                <div>
                                    <h3 className="text-sm font-bold flex items-center gap-2 mb-1">
                                        <Activity size={16} className="text-emerald-400" />
                                        AI 시장 심리 지표
                                    </h3>
                                    <p className="text-xs text-slate-400">
                                        업종 등락 비율과 AI 예측 스코어 종합
                                    </p>
                                </div>

                                <SentimentGauge
                                    score={sentiment.score}
                                    label={sentiment.label}
                                    code={sentiment.code}
                                />

                                <div className="space-y-2 pt-2 border-t border-[var(--theme-border)]/70">
                                    <div className="flex justify-between text-xs font-medium">
                                        <span className="text-emerald-400">상승 업종 {breadth.rising_count || 0}</span>
                                        <span className="text-rose-400">하락 업종 {breadth.falling_count || 0}</span>
                                    </div>
                                    <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden flex">
                                        <div
                                            className="bg-emerald-500 h-full transition-all duration-500"
                                            style={{ width: `${risingPct}%` }}
                                        />
                                        <div
                                            className="bg-rose-500 h-full transition-all duration-500"
                                            style={{ width: `${fallingPct}%` }}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* 우측: 주도 / 부진 업종 바 차트 */}
                            <div className="lg:col-span-8 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-5 shadow-sm">
                                <div className="flex items-center justify-between mb-4">
                                    <div>
                                        <h3 className="text-sm font-bold flex items-center gap-2">
                                            <BarChart3 size={16} className="text-[var(--theme-point)]" />
                                            업종별 모멘텀 & AI 스코어
                                        </h3>
                                        <p className="text-xs text-slate-400">
                                            실시간 등락률 상위 6개 / 하위 5개 업종 비교
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    {/* 상승 주도 업종 */}
                                    <div className="space-y-2.5">
                                        <div className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                                            <TrendingUp size={13} />
                                            강세 주도 업종 TOP 6
                                        </div>
                                        {topIndustries.map((ind, idx) => {
                                            const rate = Number(ind.change_rate) || 0;
                                            const widthPct = Math.min(100, Math.max(8, (Math.abs(rate) / maxAbsRate) * 100));
                                            return (
                                                <div key={idx} className="space-y-1">
                                                    <div className="flex justify-between text-xs">
                                                        <span className="font-medium truncate max-w-[160px]">{ind.industry_name}</span>
                                                        <span className="font-semibold text-emerald-400 tabular-nums">
                                                            {rate >= 0 ? `+${rate.toFixed(2)}%` : `${rate.toFixed(2)}%`}
                                                            <span className="text-[10px] text-slate-400 ml-1.5">
                                                                AI {Math.round(Number(ind.ai_score) || 50)}
                                                            </span>
                                                        </span>
                                                    </div>
                                                    <div className="h-2 rounded-full bg-slate-800/70 overflow-hidden">
                                                        <div
                                                            className={classNames(
                                                                'h-full rounded-full transition-all duration-500',
                                                                rate >= 0 ? 'bg-emerald-500/85' : 'bg-rose-500/85'
                                                            )}
                                                            style={{ width: `${widthPct}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    {/* 약세/조정 업종 */}
                                    <div className="space-y-2.5">
                                        <div className="text-xs font-semibold text-rose-400 flex items-center gap-1">
                                            <TrendingDown size={13} />
                                            약세·조정 업종
                                        </div>
                                        {bottomIndustries.map((ind, idx) => {
                                            const rate = Number(ind.change_rate) || 0;
                                            const widthPct = Math.min(100, Math.max(8, (Math.abs(rate) / maxAbsRate) * 100));
                                            return (
                                                <div key={idx} className="space-y-1">
                                                    <div className="flex justify-between text-xs">
                                                        <span className="font-medium truncate max-w-[160px]">{ind.industry_name}</span>
                                                        <span className={classNames(
                                                            'font-semibold tabular-nums',
                                                            rate < 0 ? 'text-rose-400' : 'text-emerald-400'
                                                        )}>
                                                            {rate >= 0 ? `+${rate.toFixed(2)}%` : `${rate.toFixed(2)}%`}
                                                            <span className="text-[10px] text-slate-400 ml-1.5">
                                                                AI {Math.round(Number(ind.ai_score) || 50)}
                                                            </span>
                                                        </span>
                                                    </div>
                                                    <div className="h-2 rounded-full bg-slate-800/70 overflow-hidden">
                                                        <div
                                                            className={classNames(
                                                                'h-full rounded-full transition-all duration-500',
                                                                rate < 0 ? 'bg-rose-500/85' : 'bg-emerald-500/85'
                                                            )}
                                                            style={{ width: `${widthPct}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </section>

                        {/* 최근 브리핑 히스토리 */}
                        {history.length > 1 && (
                            <section className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-5 shadow-sm space-y-3">
                                <h3 className="text-sm font-bold flex items-center gap-2">
                                    <Clock size={15} className="text-slate-400" />
                                    최근 AI 브리핑 히스토리
                                </h3>
                                <div className="divide-y divide-[var(--theme-border)]/60">
                                    {history.slice(1).map((item, idx) => (
                                        <div key={idx} className="py-3 first:pt-1 last:pb-0 space-y-1">
                                            <div className="text-[11px] font-semibold text-[var(--theme-point)]">
                                                {item.createdAt}
                                            </div>
                                            <p className="text-xs text-[var(--theme-text)]/80 leading-relaxed line-clamp-2">
                                                {String(item.insightText || '').replace(/\*\*/g, '').replace(/\n+/g, ' ')}
                                            </p>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}
                    </>
                )}
            </div>
        </div>
    );
};

export default AiInsightDetail;
