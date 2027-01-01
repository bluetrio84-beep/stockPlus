import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Cpu,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import classNames from 'classnames';
import { getAuthHeader } from '../api/stockApi';

const fmtNum = (v) => Number(v || 0).toLocaleString();

export default function AdminOpsHealthTab({ onError }) {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [runningAction, setRunningAction] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/ops/health', { headers: getAuthHeader() });
      if (!res.ok) throw new Error(`헬스 조회 실패 (HTTP ${res.status})`);
      setHealth(await res.json());
    } catch (e) {
      if (onError) onError(e.message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  const runAction = async (actionKey, url, formatMsg) => {
    if (runningAction) return;
    setRunningAction(actionKey);
    setActionMsg(null);
    try {
      const res = await fetch(url, { method: 'POST', headers: getAuthHeader() });
      if (!res.ok) throw new Error(`실행 실패 (HTTP ${res.status})`);
      const data = await res.json();
      setActionMsg(formatMsg(data));
      await loadHealth();
    } catch (e) {
      if (onError) onError(e.message);
    } finally {
      setRunningAction(null);
    }
  };

  const disk = health?.disk || {};
  const docker = health?.docker || {};
  const jvm = health?.jvm || {};
  const ms = health?.masterStats || {};
  const totalZeroMcap = Number(ms.kospiZeroMcap || 0) + Number(ms.kosdaqZeroMcap || 0);
  const badNfp = Number(health?.calendarCheck?.badJan1NfpCount || 0);
  const tables = Array.isArray(health?.tables) ? health.tables : [];
  const recentErrors = Array.isArray(health?.recentErrors) ? health.recentErrors : [];
  const nextEvents = Array.isArray(health?.calendarCheck?.nextEvents) ? health.calendarCheck.nextEvents : [];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-4 pr-0.5 animate-in fade-in duration-300">
      {/* 상단 핵심 상태 카드 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span className="inline-flex items-center gap-1.5"><HardDrive size={14} className="text-sky-400" /> 디스크 사용량</span>
            <span className="font-mono">{disk.usedPct ?? '-'}%</span>
          </div>
          <div className="text-xl font-black font-mono mt-1.5 text-[var(--theme-text)]">
            {disk.usedGb ?? '-'} <span className="text-xs font-bold text-slate-400">/ {disk.totalGb ?? '-'} GB</span>
          </div>
          <div className="w-full h-2 rounded-full bg-[var(--theme-bg)] mt-2 overflow-hidden border border-[var(--theme-border)]">
            <div
              className={classNames('h-full transition-all', Number(disk.usedPct) >= 85 ? 'bg-rose-500' : 'bg-sky-500')}
              style={{ width: `${Math.min(100, Math.max(2, Number(disk.usedPct || 0)))}%` }}
            />
          </div>
          <div className="text-[10px] text-slate-400 mt-1">
            여유 공간 {disk.freeGb ?? '-'} GB
            {docker.available && docker.buildCacheReclaimable ? ` · 캐시 회수 ${docker.buildCacheReclaimable}` : ''}
          </div>
        </div>

        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span className="inline-flex items-center gap-1.5"><Cpu size={14} className="text-indigo-400" /> JVM 메모리</span>
            <span className="font-mono">{jvm.usedPct ?? '-'}%</span>
          </div>
          <div className="text-xl font-black font-mono mt-1.5 text-[var(--theme-text)]">
            {fmtNum(jvm.usedMb)} <span className="text-xs font-bold text-slate-400">/ {fmtNum(jvm.maxMb)} MB</span>
          </div>
          <div className="w-full h-2 rounded-full bg-[var(--theme-bg)] mt-2 overflow-hidden border border-[var(--theme-border)]">
            <div
              className={classNames('h-full transition-all', Number(jvm.usedPct) >= 85 ? 'bg-amber-500' : 'bg-indigo-500')}
              style={{ width: `${Math.min(100, Math.max(2, Number(jvm.usedPct || 0)))}%` }}
            />
          </div>
          <div className="text-[10px] text-slate-400 mt-1">백엔드 컨테이너 기준</div>
        </div>

        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span className="inline-flex items-center gap-1.5"><AlertTriangle size={14} className={totalZeroMcap > 20 ? 'text-amber-400' : 'text-emerald-400'} /> 시총 0 종목</span>
            {totalZeroMcap > 20
              ? <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[9px] font-black">점검 필요</span>
              : <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[9px] font-black">양호</span>}
          </div>
          <div className="text-xl font-black font-mono mt-1.5 text-[var(--theme-text)]">
            {fmtNum(totalZeroMcap)} <span className="text-xs font-bold text-slate-400">종목</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-2">
            KOSPI {fmtNum(ms.kospiZeroMcap)} · KOSDAQ {fmtNum(ms.kosdaqZeroMcap)} (상장폐지·정지 포함 가능)
          </div>
        </div>

        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={14} className="text-cyan-400" /> 영문 코드 신규주</span>
            <span className="font-mono text-[10px]">ETF {fmtNum(ms.etfCount)}</span>
          </div>
          <div className="text-xl font-black font-mono mt-1.5 text-[var(--theme-text)]">
            {fmtNum(ms.alphaStocks)} <span className="text-xs font-bold text-slate-400">종목</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-2">
            전체 마스터 {fmtNum(ms.total)}개 · 신정 NFP 오류 {badNfp}건
          </div>
        </div>
      </div>

      {/* 원클릭 수동 실행 */}
      <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-[var(--theme-text)] flex items-center gap-1.5">
              <Activity size={16} className="text-amber-400" />
              데이터 점검 · 수동 실행
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {health?.checkedAt ? `마지막 확인: ${health.checkedAt}` : '상태 불러오는 중...'}
            </p>
          </div>
          <button
            type="button"
            onClick={loadHealth}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] hover:border-[var(--theme-point)] text-xs font-bold"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            새로고침
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!!runningAction}
            onClick={() => runAction(
              'mcap',
              '/api/admin/ops/backfill-market-cap',
              (d) => `전 종목 시가총액 갱신 완료 · 스캔 ${fmtNum(d.totalScanned)}개 / 반영 ${fmtNum(d.updatedCount)}개`
            )}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-black shadow"
          >
            {runningAction === 'mcap' ? <Loader2 size={14} className="animate-spin" /> : <Database size={14} />}
            전 종목 시총 보충
          </button>

          <button
            type="button"
            disabled={!!runningAction}
            onClick={() => runAction(
              'calendar',
              '/api/admin/ops/refresh-calendar',
              (d) => `주요 증시 캘린더 재동기화 완료 · 총 ${fmtNum(d.eventCount)}건`
            )}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-black shadow"
          >
            {runningAction === 'calendar' ? <Loader2 size={14} className="animate-spin" /> : <Calendar size={14} />}
            증시 캘린더 재동기화
          </button>

          <button
            type="button"
            disabled={!!runningAction}
            onClick={() => runAction(
              'cache',
              '/api/admin/ops/clear-cache',
              (d) => `캐시 초기화 완료 · 공시 ${d.clearedDisclosureEntries || 0}건 / ETF랭킹 ${d.clearedEtfRankingEntries || 0}건 / ETF상세 ${d.clearedEtfDetailEntries || 0}건`
            )}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-black shadow"
          >
            {runningAction === 'cache' ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            ETF · 공시 · 뉴스 캐시 비우기
          </button>

          <button
            type="button"
            disabled={!!runningAction}
            onClick={() => {
              if (!window.confirm('Docker 빌드 캐시와 미사용(dangling) 이미지만 정리합니다.\n운영 DB 볼륨과 실행 중인 컨테이너는 절대 건드리지 않습니다.\n진행할까요?')) return;
              runAction(
                'docker',
                '/api/admin/ops/docker-cleanup',
                (d) => `Docker 찌꺼기 정리 완료 · 확보 ${d.gainedGb ?? 0}GB (남은 여유 ${d.freeAfterGb ?? '-'}GB) · 빌드캐시: ${d.builderSummary || '-'} / 이미지: ${d.imageSummary || '-'}`
              );
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-black shadow"
          >
            {runningAction === 'docker' ? <Loader2 size={14} className="animate-spin" /> : <HardDrive size={14} />}
            도커 찌꺼기 정리 (볼륨 제외)
          </button>
        </div>

        {actionMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold">
            {actionMsg}
          </div>
        )}

        {nextEvents.length > 0 && (
          <div className="pt-2 border-t border-[var(--theme-border)]/60 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-black text-slate-400">다가오는 증시 일정:</span>
            {nextEvents.map((ev, idx) => (
              <span key={`${ev.event_date}-${idx}`} className="px-2.5 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-slate-300 font-bold">
                <span className="font-mono text-cyan-400 mr-1.5">{ev.event_date}</span>
                {ev.title}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* DB 테이블 헬스 & 최근 오류 로그 */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-[var(--theme-bg)] border-b border-[var(--theme-border)] text-xs font-black flex items-center gap-1.5">
            <Database size={14} className="text-emerald-400" />
            핵심 테이블 · 수집기 적재 현황
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-400 border-b border-[var(--theme-border)]/60">
                <tr>
                  <th className="text-left px-4 py-2 font-bold">테이블</th>
                  <th className="text-right px-3 py-2 font-bold">건수</th>
                  <th className="text-right px-4 py-2 font-bold">최신 적재</th>
                  <th className="text-center px-3 py-2 font-bold">상태</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--theme-border)]/60">
                {tables.map((t) => (
                  <tr key={t.table} className="hover:bg-[var(--theme-bg)]/50">
                    <td className="px-4 py-2.5">
                      <div className="font-black text-[var(--theme-text)]">{t.label}</div>
                      <div className="text-[10px] font-mono text-slate-500">{t.table}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold">{fmtNum(t.rowCount)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap">{t.latestAt || '-'}</td>
                    <td className="px-3 py-2.5 text-center">
                      {t.ok
                        ? <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-black">정상</span>
                        : <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 text-[10px] font-black">오류</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-[var(--theme-bg)] border-b border-[var(--theme-border)] text-xs font-black flex items-center gap-1.5">
            <AlertTriangle size={14} className="text-amber-400" />
            최근 수집기 ERROR / WARN 로그 (최신 10건)
          </div>
          <div className="divide-y divide-[var(--theme-border)]/60 max-h-[360px] overflow-y-auto custom-scrollbar">
            {recentErrors.length === 0 ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">
                최근 ERROR / WARN 로그가 없습니다.
              </div>
            ) : recentErrors.map((log) => (
              <div key={log.id} className="px-4 py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className={classNames(
                    'px-1.5 py-0.5 rounded font-black',
                    log.log_level === 'ERROR' ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400'
                  )}>
                    {log.log_level}
                  </span>
                  <span className="font-mono text-slate-500">{log.created_at}</span>
                </div>
                <div className="text-[11px] text-[var(--theme-text)]/90 break-words">{log.message}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
