import React, { useEffect, useState, useCallback } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock, Database, RefreshCw, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { getAuthHeader } from '../api/stockApi';
import classNames from 'classnames';

const statusBadge = (status) => {
    switch (status) {
        case 'SUCCESS':
            return { cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', label: '정상' };
        case 'EMPTY':
            return { cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30', label: '조건통과 0건' };
        case 'FAILED':
            return { cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', label: '실패' };
        default:
            return { cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30', label: '미실행' };
    }
};

const decisionBadge = (decision) => {
    switch (decision) {
        case 'PROMOTED':
        case 'INITIAL_INSTALL':
            return { cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', label: decision === 'INITIAL_INSTALL' ? '최초설치' : '승격됨' };
        case 'REJECTED':
            return { cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30', label: '거절됨' };
        default:
            return { cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', label: decision || '오류' };
    }
};

const fmtSigned = (v, digits = 2, suffix = '') => {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '-';
    const n = Number(v);
    return `${n > 0 ? '+' : ''}${n.toFixed(digits)}${suffix}`;
};

export default function AiOpsStatusPanel() {
    const [date, setDate] = useState('');
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async (target = '') => {
        setLoading(true);
        setError('');
        try {
            const qs = target ? `?date=${encodeURIComponent(target)}` : '';
            const res = await fetch(`/api/admin/intelligence/ai-ops-status${qs}`, {
                headers: getAuthHeader(),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            setData(json);
            if (!target && json?.date) setDate(json.date);
        } catch (e) {
            setError(e.message || '운영 현황을 불러오지 못했습니다.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load('');
    }, [load]);

    const bb = data?.blackbox || {};
    const lb = data?.latestBatch || {};
    const kis = data?.kisStatus || {};
    const hold = kis.holdReason || null;
    const slots = Array.isArray(data?.slots) ? data.slots : [];
    const promotions = Array.isArray(data?.promotions) ? data.promotions : [];
    const bbOk = bb.message && String(bb.message).includes('[지능완료]');
    const bbErr = bb.message && String(bb.message).includes('[분석오류]');

    return (
        <div className="space-y-5">
            {/* 상단 컨트롤 */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm">
                <div className="flex items-center gap-2.5">
                    <Activity size={18} className="text-indigo-400" />
                    <div>
                        <h2 className="text-sm font-black">오늘의 AI 실행 현황</h2>
                        <p className="text-[11px] text-slate-400">
                            회차별 수집 배치 · 모델 버전 · 유효 추론 · 추천 저장 · 블랙박스 · KIS 매수 보류 사유를 한눈에 점검합니다.
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    {data?.latestRunDate && data.latestRunDate !== date && (
                        <button
                            type="button"
                            onClick={() => {
                                setDate(data.latestRunDate);
                                load(data.latestRunDate);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 text-xs font-bold transition-all whitespace-nowrap"
                        >
                            최근 실행일 ({data.latestRunDate}) 보기
                        </button>
                    )}
                    <input
                        type="date"
                        value={date}
                        onChange={(e) => {
                            const v = e.target.value;
                            setDate(v);
                            if (v) load(v);
                        }}
                        className="px-3 py-1.5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] text-xs font-bold outline-none focus:border-indigo-500"
                    />
                    <button
                        type="button"
                        onClick={() => load(date)}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] hover:border-indigo-500 text-xs font-bold transition-all"
                    >
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                        새로고침
                    </button>
                </div>
            </div>

            {error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs font-bold px-4 py-3">
                    {error}
                </div>
            )}

            {/* 핵심 요약 카드 3종 */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-bold">
                        <span className="inline-flex items-center gap-1.5"><Database size={13} className="text-cyan-400" /> 최신 수집 배치</span>
                        <span className={classNames(
                            'px-2 py-0.5 rounded-full text-[10px] font-black border',
                            lb.status === 'COMPLETED' ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                : lb.status === 'FAILED' ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                    : 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                        )}>{lb.status || '기록 없음'}</span>
                    </div>
                    <div className="text-sm font-black font-mono truncate">{lb.batchId || '-'}</div>
                    <div className="text-[11px] text-slate-400">
                        저장 {lb.totalSaved != null ? `${Number(lb.totalSaved).toLocaleString()}건` : '-'} · 완료 {lb.finishedAt || '-'}
                    </div>
                </div>

                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-bold">
                        <span className="inline-flex items-center gap-1.5"><Clock size={13} className="text-indigo-400" /> 블랙박스 갱신</span>
                        {bbOk ? <CheckCircle2 size={15} className="text-emerald-400" />
                            : bbErr ? <XCircle size={15} className="text-rose-400" />
                                : <Clock size={15} className="text-slate-500" />}
                    </div>
                    <div className="text-sm font-black font-mono">{bb.createdAt ? bb.createdAt.slice(11) : '당일 기록 없음'}</div>
                    <div className="text-[11px] text-slate-400 truncate" title={bb.message || ''}>
                        {bb.message || '장중 09:00~15:40 · 30분 주기 실행'}
                    </div>
                </div>

                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-bold">
                        <span className="inline-flex items-center gap-1.5">
                            {hold ? <ShieldAlert size={13} className="text-amber-400" /> : <ShieldCheck size={13} className="text-emerald-400" />}
                            KIS 매수 보류 사유
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">{hold?.loggedAt || ''}</span>
                    </div>
                    <div className={classNames('text-xs font-black truncate', hold ? 'text-amber-400' : 'text-emerald-400')} title={hold?.title || ''}>
                        {hold ? hold.title : '당일 보류·중단 사유 없음'}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate" title={hold?.detail || ''}>
                        {hold?.detail || '보유 종목 손절·익절 감시 정상'}
                    </div>
                </div>
            </div>

            {/* 회차별 AI 실행 현황 테이블 */}
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 border-b border-[var(--theme-border)] flex items-center justify-between">
                    <h3 className="text-xs font-black tracking-wide">회차별 실행 현황 ({date})</h3>
                    <span className="text-[11px] text-slate-400">09:40은 관측 전용 (추천 테이블 미덮어쓰기)</span>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                        <thead className="bg-[var(--theme-bg)] text-slate-400 border-b border-[var(--theme-border)]">
                            <tr>
                                <th className="text-left px-4 py-2.5 font-bold">회차</th>
                                <th className="text-left px-3 py-2.5 font-bold">상태</th>
                                <th className="text-left px-3 py-2.5 font-bold">실행 시각</th>
                                <th className="text-left px-3 py-2.5 font-bold">사용 배치 (시각 · 건수)</th>
                                <th className="text-left px-3 py-2.5 font-bold">모델 버전</th>
                                <th className="text-right px-3 py-2.5 font-bold">유효 추론</th>
                                <th className="text-right px-4 py-2.5 font-bold">추천 저장</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--theme-border)]">
                            {slots.map((s) => {
                                const badge = statusBadge(s.status);
                                return (
                                    <tr key={s.slot} className="hover:bg-[var(--theme-bg)]/50 transition-colors">
                                        <td className="px-4 py-3 font-black whitespace-nowrap">{s.label}</td>
                                        <td className="px-3 py-3 whitespace-nowrap">
                                            <span className={classNames('px-2 py-0.5 rounded-full text-[10px] font-black border', badge.cls)}>
                                                {badge.label}
                                            </span>
                                        </td>
                                        <td className="px-3 py-3 font-mono text-slate-300 whitespace-nowrap">{s.ranAt || '-'}</td>
                                        <td className="px-3 py-3 font-mono text-[11px] whitespace-nowrap">
                                            {s.sourceBatchId ? (
                                                <span>
                                                    {s.sourceBatchId}
                                                    {s.batchFinishedAt ? ` · ${s.batchFinishedAt}` : ''}
                                                    {s.batchSaved != null ? ` (${Number(s.batchSaved).toLocaleString()}건)` : ''}
                                                </span>
                                            ) : '-'}
                                        </td>
                                        <td className="px-3 py-3 font-mono text-[11px] text-indigo-300 whitespace-nowrap">{s.modelVersion || '-'}</td>
                                        <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                                            {s.validInferCnt != null ? `${Number(s.validInferCnt).toLocaleString()}건` : '-'}
                                        </td>
                                        <td className="px-4 py-3 text-right font-mono font-black whitespace-nowrap">
                                            {s.status === 'NOT_RUN' ? '-' : `${Number(s.savedCount || 0).toLocaleString()}건`}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* 재학습 · 승격 이력 테이블 */}
            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 border-b border-[var(--theme-border)] flex items-center justify-between">
                    <h3 className="text-xs font-black tracking-wide inline-flex items-center gap-1.5">
                        <AlertTriangle size={13} className="text-indigo-400" />
                        재학습 · 승격 이력 (최근 15회)
                    </h3>
                    <span className="text-[11px] text-slate-400">ai_model_promotion_history</span>
                </div>
                <div className="overflow-x-auto">
                    {promotions.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-slate-400">
                            아직 저장된 승격 심사 이력이 없습니다. 다음 재학습 실행부터 후보/운영 비교 결과와 사유가 자동 기록됩니다.
                        </div>
                    ) : (
                        <table className="w-full text-xs">
                            <thead className="bg-[var(--theme-bg)] text-slate-400 border-b border-[var(--theme-border)]">
                                <tr>
                                    <th className="text-left px-4 py-2.5 font-bold">실행 시각</th>
                                    <th className="text-left px-3 py-2.5 font-bold">판정</th>
                                    <th className="text-left px-3 py-2.5 font-bold">후보 → 운영 버전</th>
                                    <th className="text-left px-3 py-2.5 font-bold">비교 구간</th>
                                    <th className="text-right px-3 py-2.5 font-bold">공통일</th>
                                    <th className="text-right px-3 py-2.5 font-bold">Daily IC (후보/운영)</th>
                                    <th className="text-right px-3 py-2.5 font-bold">AI Top10</th>
                                    <th className="text-right px-3 py-2.5 font-bold">QAS Top10</th>
                                    <th className="text-right px-3 py-2.5 font-bold">유효율</th>
                                    <th className="text-left px-4 py-2.5 font-bold">사유</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--theme-border)]">
                                {promotions.map((p) => {
                                    const d = decisionBadge(p.decision);
                                    return (
                                        <tr key={p.id} className="hover:bg-[var(--theme-bg)]/50 transition-colors">
                                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{p.ranAt}</td>
                                            <td className="px-3 py-2.5 whitespace-nowrap">
                                                <span className={classNames('px-2 py-0.5 rounded-full text-[10px] font-black border', d.cls)}>
                                                    {d.label}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                                                {p.candidateVersion || '-'} → {p.liveVersion || '-'}
                                            </td>
                                            <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                                                {p.gateStartDate && p.gateEndDate ? `${p.gateStartDate}~${p.gateEndDate}` : '-'}
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">{p.pairedDays != null ? `${p.pairedDays}d` : '-'}</td>
                                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                                                {fmtSigned(p.icNew, 4)} / {fmtSigned(p.icLive, 4)}
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                                                {fmtSigned(p.aiTop10New, 2, '%')} / {fmtSigned(p.aiTop10Old, 2, '%')}
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                                                {fmtSigned(p.qasTop10New, 2, '%')} / {fmtSigned(p.qasTop10Old, 2, '%')}
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                                                {p.validRatio != null ? `${Number(p.validRatio).toFixed(1)}%` : '-'}
                                            </td>
                                            <td className="px-4 py-2.5 text-[11px] text-slate-300 max-w-[320px] truncate" title={p.reason || ''}>
                                                {p.reason || '-'}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
        </div>
    );
}
