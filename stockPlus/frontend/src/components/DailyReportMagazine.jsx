import React, { useEffect, useState } from 'react';
import { Newspaper, Calendar, Send, Clock, FileText, Sparkles, ShieldCheck, RefreshCw, Loader2 } from 'lucide-react';

const SECTION_PREVIEWS = [
    { num: '1', title: '글로벌 브리핑', desc: '국내외 주가지수, 미국·한국 국채금리, 원·달러 환율, 원자재(WTI·금·BTC), VIX 및 미 증시 주요 등락 종목' },
    { num: '2', title: '국내 포커스', desc: '코스피·코스닥 수급(외국인/기관/개인), 시가총액 상위주 및 대형 이벤트, 증권사 월간 예상 밴드' },
    { num: '3', title: '매크로 인사이트', desc: '국내외 주요 경제지표(생산·소비·물가·금리) 및 중앙은행·증권사 거시 전망 요약' },
    { num: '4', title: '테마 스냅샷', desc: '반도체·AI 인프라·전력·로봇·보안·바이오·소비재 등 당일 리포트 기반 핵심 테마 및 주도주 정리' },
    { num: '5', title: '업종 뷰', desc: '증권사 리포트 기준 강세 업종 vs 약세 업종 분류 및 업종별 차별화 포인트' },
    { num: '6', title: '뉴스 톱라인', desc: '당일 증시 핵심 이슈 3~4건 및 리포트 기반 투자 해석' },
    { num: '7', title: '전략 노트', desc: '증권사 월간/데일리 투자전략 종합 및 포트폴리오 대응 방향' },
    { num: '8', title: '오늘의 추천 10선', desc: '리포트 내 Top Picks, 목표주가 상향 및 신규 매수 의견 10종목 표 정리' },
    { num: '9', title: '주요 일정', desc: '국내외 경제지표 발표, FOMC·금통위, 주요 기업 실적 및 정책 캘린더' },
    { num: '10', title: '리스크 체크 & 최종 요약', desc: '시장 하방 리스크 점검, 핵심 한 줄 요약 및 종합 결론' },
];

const NumberBadge = ({ num }) => (
    <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 text-white text-xs font-black shadow-sm shrink-0">
        {num}
    </span>
);

const SectionCard = ({ emoji, title, children, commentary, sources }) => {
    const cleanNum = String(emoji || '').replace(/[^\d]/g, '') || emoji;
    return (
        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 space-y-3 shadow-sm">
            <h2 className="text-base md:text-lg font-extrabold border-b border-[var(--theme-border)] pb-2.5 flex items-center gap-2.5">
                <NumberBadge num={cleanNum} />
                <span>{title}</span>
            </h2>
        <div className="text-xs md:text-sm leading-relaxed space-y-2">{children}</div>
        {sources && (
            <p className="text-[11px] text-slate-400 pt-1">📍 출처: {sources}</p>
        )}
        {commentary && (
            <div className="p-3.5 rounded-xl bg-indigo-500/10 border-l-4 border-indigo-500 text-xs md:text-sm leading-relaxed">
                <strong className="text-indigo-300">💬 해설:</strong> {commentary}
            </div>
        )}
    </div>
    );
};

const DailyReportMagazine = () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
    const [selectedDate, setSelectedDate] = useState(today);
    const [magazine, setMagazine] = useState(null);
    const [availableDates, setAvailableDates] = useState([]);
    const [loading, setLoading] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const [notice, setNotice] = useState({ text: '', type: 'info' });

    const showNotice = (text, type = 'info') => {
        setNotice({ text, type });
        setTimeout(() => setNotice({ text: '', type: 'info' }), 5000);
    };

    const getAuthHeaders = () => {
        const token = localStorage.getItem('token');
        return {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
        };
    };

    const fetchMagazine = async (dateToLoad) => {
        setLoading(true);
        try {
            const q = dateToLoad ? `?date=${encodeURIComponent(dateToLoad)}` : '';
            const res = await fetch(`/api/admin/magazine${q}`, { headers: getAuthHeaders() });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            setAvailableDates(data.availableDates || []);
            setMagazine(data.found ? data.magazine : null);
        } catch (err) {
            showNotice(`매거진 조회 실패: ${err.message}`, 'error');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchMagazine(selectedDate);
    }, [selectedDate]);

    const handleGenerate = async () => {
        if (generating) return;
        setGenerating(true);
        showNotice(`${selectedDate} 기준 백그라운드 생성을 시작합니다 (약 40~90초 소요, 화면을 잠시 벗어나도 계속 진행)...`, 'info');
        try {
            const res = await fetch(`/api/admin/magazine/generate?date=${encodeURIComponent(selectedDate)}`, {
                method: 'POST',
                headers: getAuthHeaders(),
            });
            const contentType = res.headers.get('content-type') || '';
            if (!res.ok || !contentType.includes('application/json')) {
                await fetchMagazine(selectedDate);
                showNotice(`요청 응답 오류(HTTP ${res.status}), 최신 저장 상태를 다시 불러왔습니다.`, 'info');
                setGenerating(false);
                return;
            }
            const data = await res.json();
            // 즉시 완료 응답(구버전 호환)
            if (data.status === 'SUCCESS') {
                showNotice(`생성 완료! 총 ${data.reportCount || 0}건의 리포트를 취합했습니다.`, 'success');
                await fetchMagazine(selectedDate);
                setGenerating(false);
                return;
            }
            if (data.status === 'ERROR') {
                showNotice(data.message || '매거진 생성에 실패했습니다.', 'error');
                setGenerating(false);
                return;
            }

            // 비동기 RUNNING 상태 → 4초 간격 폴링 (최대 4분)
            const started = Date.now();
            while (Date.now() - started < 240000) {
                await new Promise((r) => setTimeout(r, 4000));
                const elapsedSec = Math.round((Date.now() - started) / 1000);
                try {
                    const stRes = await fetch(`/api/admin/magazine/status?date=${encodeURIComponent(selectedDate)}`, {
                        headers: getAuthHeaders(),
                    });
                    if (!stRes.ok) continue;
                    const st = await stRes.json();
                    if (st.status === 'RUNNING') {
                        setNotice({
                            text: `${st.message || '매거진 생성 진행 중...'} (${elapsedSec}초 경과)`,
                            type: 'info',
                        });
                    } else if (st.status === 'SUCCESS') {
                        showNotice(`생성 완료! 총 ${st.reportCount || 0}건의 리포트를 취합했습니다. (${elapsedSec}초)`, 'success');
                        await fetchMagazine(selectedDate);
                        setGenerating(false);
                        return;
                    } else if (st.status === 'ERROR') {
                        showNotice(st.message || '매거진 생성에 실패했습니다.', 'error');
                        setGenerating(false);
                        return;
                    }
                } catch {
                    // 일시적 모바일 네트워크 끊김 무시하고 재시도
                }
            }
            await fetchMagazine(selectedDate);
            showNotice('생성 시간이 길어지고 있습니다. 잠시 후 새로고침해 확인해 주세요.', 'info');
        } catch (err) {
            await fetchMagazine(selectedDate);
            showNotice(`응답 대기 중 연결이 끊어졌으나 백엔드 저장 상태를 다시 불러왔습니다. (${err.message})`, 'info');
        } finally {
            setGenerating(false);
        }
    };

    const handleBlogDraft = async () => {
        if (publishing || !magazine) return;
        setPublishing(true);
        try {
            const res = await fetch('/api/admin/magazine/blog-draft', {
                method: 'POST',
                headers: getAuthHeaders(),
                body: JSON.stringify({ date: selectedDate }),
            });
            const data = await res.json();
            if (data.status === 'SUCCESS') {
                showNotice(data.message || '네이버 블로그 임시저장 완료!', 'success');
            } else {
                showNotice(data.message || '네이버 블로그 임시저장 실패', 'error');
            }
        } catch (err) {
            showNotice(`블로그 임시저장 오류: ${err.message}`, 'error');
        } finally {
            setPublishing(false);
        }
    };

    const summary = magazine?.summary || null;

    return (
        <div className="h-full overflow-y-auto bg-[var(--theme-bg)] text-[var(--theme-text)] p-4 md:p-6">
            <div className="max-w-5xl mx-auto space-y-5">
                {/* 상단 헤더 */}
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="p-2.5 rounded-xl bg-indigo-600/15 text-indigo-400 border border-indigo-500/20 shrink-0">
                            <Newspaper size={22} />
                        </div>
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h1 className="text-lg md:text-xl font-black tracking-tight">DAILY REPORT MAGAZINE</h1>
                                <span className={`px-2 py-0.5 text-[11px] font-bold rounded-full border ${
                                    magazine
                                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                        : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                }`}>
                                    {magazine ? `${magazine.reportCount || 0}건 취합 완료` : '미생성'}
                                </span>
                            </div>
                            <p className="text-xs md:text-sm text-slate-400 mt-1">
                                네이버 증권 리서치(시황·투자·종목·산업·경제·채권) 통합 요약 및 블로그 발행용 데일리 매거진
                            </p>
                        </div>
                    </div>

                    {/* 날짜 조회 & 생성 & 블로그 임시저장 컨트롤 */}
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-semibold">
                            <Calendar size={15} className="text-indigo-400" />
                            <input
                                type="date"
                                value={selectedDate}
                                onChange={(e) => setSelectedDate(e.target.value)}
                                className="bg-transparent outline-none text-xs font-bold"
                            />
                        </div>

                        <button
                            type="button"
                            onClick={handleGenerate}
                            disabled={generating}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                        >
                            {generating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                            <span>{generating ? '생성 중...' : (magazine ? '재생성' : '지금 생성')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleBlogDraft}
                            disabled={publishing || !magazine}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                        >
                            {publishing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                            <span>{publishing ? '저장 중...' : '네이버 블로그 임시저장'}</span>
                        </button>
                    </div>
                </div>

                {/* 최근 생성 날짜 빠른 선택 */}
                {availableDates.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-slate-400 font-semibold mr-1">저장된 리포트:</span>
                        {availableDates.slice(0, 10).map((d) => (
                            <button
                                key={d.reportDate}
                                type="button"
                                onClick={() => setSelectedDate(d.reportDate)}
                                className={`px-2.5 py-1 rounded-lg border font-semibold transition-colors cursor-pointer ${
                                    selectedDate === d.reportDate
                                        ? 'bg-indigo-600 border-indigo-500 text-white'
                                        : 'bg-[var(--theme-header)] border-[var(--theme-border)] text-slate-300 hover:border-indigo-400'
                                }`}
                            >
                                {d.reportDate} ({d.reportCount}건)
                            </button>
                        ))}
                    </div>
                )}

                {notice.text && (
                    <div className={`px-4 py-2.5 rounded-xl border text-xs font-semibold ${
                        notice.type === 'error'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : notice.type === 'success'
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-300'
                    }`}>
                        {notice.text}
                    </div>
                )}

                {/* 메타 배너 */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 flex items-center gap-3">
                        <Clock size={18} className="text-cyan-400 shrink-0" />
                        <div>
                            <div className="text-[11px] text-slate-400 font-semibold">자동 생성 스케줄</div>
                            <div className="text-sm font-bold mt-0.5">매일 오전 08:25</div>
                        </div>
                    </div>
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 flex items-center gap-3">
                        <FileText size={18} className="text-indigo-400 shrink-0" />
                        <div>
                            <div className="text-[11px] text-slate-400 font-semibold">수집 대상 리포트</div>
                            <div className="text-sm font-bold mt-0.5">
                                {magazine ? `6개 섹션 ${magazine.reportCount}건 취합` : '네이버 증권 6개 섹션 (~70건)'}
                            </div>
                        </div>
                    </div>
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4 flex items-center gap-3">
                        <Sparkles size={18} className="text-emerald-400 shrink-0" />
                        <div>
                            <div className="text-[11px] text-slate-400 font-semibold">선택 기준일</div>
                            <div className="text-sm font-bold mt-0.5">
                                {selectedDate} {magazine ? `(${magazine.updatedAt} 갱신)` : '(미생성)'}
                            </div>
                        </div>
                    </div>
                </div>

                {loading ? (
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-12 text-center text-sm text-slate-400 flex flex-col items-center gap-2">
                        <Loader2 size={24} className="animate-spin text-indigo-400" />
                        <span>데일리 매거진 데이터를 불러오는 중...</span>
                    </div>
                ) : summary ? (
                    <div className="space-y-4">
                        {/* 리포트 타이틀 카드 */}
                        <div className="bg-gradient-to-r from-indigo-950/80 to-slate-900 border border-indigo-500/30 rounded-2xl p-5">
                            <div className="text-xs font-bold text-cyan-300">{summary.subtitle}</div>
                            <div className="text-lg md:text-xl font-black text-white mt-1">{summary.title}</div>
                            {summary.oneLineSummary && (
                                <div className="mt-3 text-xs md:text-sm font-semibold text-indigo-200 bg-black/25 px-3.5 py-2 rounded-xl border border-indigo-400/20">
                                    “{summary.oneLineSummary}”
                                </div>
                            )}
                        </div>

                        {/* 5장 인포그래픽 카드뉴스 갤러리 */}
                        {summary.cardImages?.length > 0 && (
                            <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 space-y-3">
                                <div className="flex items-center justify-between">
                                    <h2 className="text-sm md:text-base font-extrabold">🖼️ 데일리 인포그래픽 카드뉴스 ({summary.cardImages.length}장)</h2>
                                    <span className="text-[11px] text-slate-400">클릭 시 원본 크게 보기 · 블로그 임시저장 시 본문 자동 삽입</span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    {summary.cardImages.map((imgUrl, idx) => (
                                        <a
                                            key={imgUrl}
                                            href={imgUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="block rounded-xl overflow-hidden border border-[var(--theme-border)] hover:border-indigo-400 transition-colors bg-slate-950"
                                        >
                                            <img
                                                src={imgUrl}
                                                alt={`데일리 인포그래픽 카드 ${idx + 1}`}
                                                className="w-full h-auto object-contain"
                                                loading="lazy"
                                            />
                                        </a>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* 1. 글로벌 브리핑 */}
                        <SectionCard emoji="1️⃣" title="글로벌 브리핑" commentary={summary.globalBriefing?.commentary} sources={summary.globalBriefing?.sources}>
                            {summary.globalBriefing?.metrics?.length > 0 && (
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2">
                                    {summary.globalBriefing.metrics.map((m, i) => (
                                        <div key={i} className="p-2.5 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)]">
                                            <div className="text-[11px] text-slate-400">{m.label}</div>
                                            <div className="font-bold text-sm mt-0.5">{m.value}</div>
                                            {m.change && <div className="text-[11px] text-cyan-400">{m.change}</div>}
                                        </div>
                                    ))}
                                </div>
                            )}
                            <ul className="list-disc pl-5 space-y-1">
                                {(summary.globalBriefing?.highlights || []).map((h, i) => <li key={i}>{h}</li>)}
                            </ul>
                        </SectionCard>

                        {/* 2. 국내 포커스 */}
                        <SectionCard emoji="2️⃣" title="국내 포커스" commentary={summary.domesticFocus?.commentary} sources={summary.domesticFocus?.sources}>
                            <ul className="list-disc pl-5 space-y-1">
                                {(summary.domesticFocus?.bullets || []).map((b, i) => <li key={i}>{b}</li>)}
                            </ul>
                            {summary.domesticFocus?.expectedBands?.length > 0 && (
                                <div className="flex flex-wrap gap-2 pt-1">
                                    {summary.domesticFocus.expectedBands.map((b, i) => (
                                        <span key={i} className="px-2.5 py-1 rounded-lg bg-[var(--theme-bg)] border border-[var(--theme-border)] text-xs font-semibold">
                                            {b.broker}: {b.band}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </SectionCard>

                        {/* 3. 매크로 인사이트 */}
                        <SectionCard emoji="3️⃣" title="매크로 인사이트" commentary={summary.macroInsight?.commentary} sources={summary.macroInsight?.sources}>
                            <ul className="list-disc pl-5 space-y-1">
                                {(summary.macroInsight?.bullets || []).map((b, i) => <li key={i}>{b}</li>)}
                            </ul>
                        </SectionCard>

                        {/* 4. 테마 스냅샷 */}
                        <SectionCard emoji="4️⃣" title="테마 스냅샷" commentary={summary.themeSnapshot?.commentary} sources={summary.themeSnapshot?.sources}>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                {(summary.themeSnapshot?.themes || []).map((t, i) => (
                                    <div key={i} className="p-3 rounded-xl bg-[var(--theme-bg)] border border-[var(--theme-border)]">
                                        <div className="font-bold text-indigo-300">{t.name} <span className="text-xs font-normal text-slate-400">({t.stocks})</span></div>
                                        <div className="text-xs text-slate-300 mt-1">{t.summary}</div>
                                    </div>
                                ))}
                            </div>
                        </SectionCard>

                        {/* 5. 업종 뷰 */}
                        <SectionCard emoji="5️⃣" title="업종 뷰" commentary={summary.sectorView?.commentary} sources={summary.sectorView?.sources}>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20">
                                    <div className="font-bold text-emerald-400 mb-1">🔼 강세 업종</div>
                                    <div className="text-xs">{(summary.sectorView?.bullish || []).join(', ') || '-'}</div>
                                </div>
                                <div className="p-3 rounded-xl bg-rose-500/5 border border-rose-500/20">
                                    <div className="font-bold text-rose-400 mb-1">🔽 약세 업종</div>
                                    <div className="text-xs">{(summary.sectorView?.bearish || []).join(', ') || '-'}</div>
                                </div>
                            </div>
                        </SectionCard>

                        {/* 6. 뉴스 톱라인 */}
                        <SectionCard emoji="6️⃣" title="뉴스 톱라인" commentary={summary.newsTopline?.commentary} sources={summary.newsTopline?.sources}>
                            <ul className="space-y-2">
                                {(summary.newsTopline?.items || []).map((n, i) => (
                                    <li key={i}><strong>{n.headline}:</strong> {n.detail}</li>
                                ))}
                            </ul>
                        </SectionCard>

                        {/* 7. 전략 노트 */}
                        <SectionCard emoji="7️⃣" title="전략 노트" commentary={summary.strategyNote?.commentary} sources={summary.strategyNote?.sources}>
                            <ul className="space-y-2">
                                {(summary.strategyNote?.strategies || []).map((s, i) => (
                                    <li key={i}><strong>{s.title}:</strong> {s.detail}</li>
                                ))}
                            </ul>
                        </SectionCard>

                        {/* 8. 오늘의 추천 10선 */}
                        <SectionCard emoji="8️⃣" title="오늘의 추천 10선" commentary={summary.topPicks?.commentary} sources={summary.topPicks?.sources}>
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                        <tr className="bg-[var(--theme-bg)] border-b border-[var(--theme-border)]">
                                            <th className="p-2.5 font-bold">종목</th>
                                            <th className="p-2.5 font-bold">포인트 / 목표가</th>
                                            <th className="p-2.5 font-bold">증권사 코멘트</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(summary.topPicks?.rows || []).map((r, i) => (
                                            <tr key={i} className="border-b border-[var(--theme-border)]/60">
                                                <td className="p-2.5 font-bold whitespace-nowrap">{r.stock}</td>
                                                <td className="p-2.5 whitespace-nowrap">
                                                    <div>{r.point}</div>
                                                    <div className="text-indigo-400 font-bold">{r.targetPrice}</div>
                                                </td>
                                                <td className="p-2.5 text-slate-300">{r.brokerComment}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </SectionCard>

                        {/* 9. 주요 일정 */}
                        <SectionCard emoji="9️⃣" title="주요 일정" commentary={summary.keySchedule?.commentary} sources={summary.keySchedule?.sources}>
                            <ul className="space-y-1.5">
                                {(summary.keySchedule?.events || []).map((ev, i) => (
                                    <li key={i}><strong className="text-cyan-300">{ev.date}:</strong> {ev.event}</li>
                                ))}
                            </ul>
                        </SectionCard>

                        {/* 10. 리스크 체크 & 최종 요약 */}
                        <SectionCard emoji="🔟" title="리스크 체크" commentary={summary.riskCheck?.commentary} sources={summary.riskCheck?.sources}>
                            <ul className="space-y-2">
                                {(summary.riskCheck?.risks || []).map((r, i) => (
                                    <li key={i}><strong>{r.category}:</strong> {r.detail}</li>
                                ))}
                            </ul>
                        </SectionCard>

                        {summary.finalConclusion && (
                            <div className="bg-indigo-600/15 border border-indigo-500/30 rounded-2xl p-5 space-y-2.5">
                                <h3 className="text-lg font-black text-indigo-300">✅ 최종 요약</h3>
                                <p className="text-sm md:text-base font-bold leading-relaxed">{summary.finalConclusion}</p>
                            </div>
                        )}
                    </div>
                ) : (
                    /* 미생성 상태일 때 10개 섹션 프리뷰 표시 */
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 space-y-4">
                        <div className="flex items-center justify-between border-b border-[var(--theme-border)] pb-3">
                            <h2 className="text-sm md:text-base font-extrabold">10개 섹션 리포트 구성 ({selectedDate} 미생성)</h2>
                            <span className="text-[11px] text-slate-400">상단 [지금 생성] 버튼으로 바로 생성할 수 있습니다</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {SECTION_PREVIEWS.map((sec) => (
                                <div key={sec.title} className="p-3.5 rounded-xl bg-[var(--theme-bg)]/70 border border-[var(--theme-border)] space-y-1.5">
                                    <div className="text-xs md:text-sm font-extrabold flex items-center gap-2">
                                        <NumberBadge num={sec.num} />
                                        <span>{sec.title}</span>
                                    </div>
                                    <p className="text-xs text-slate-400 leading-relaxed">{sec.desc}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* 참고 및 유의사항 */}
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-4 text-xs text-slate-400 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-slate-300">
                        <ShieldCheck size={15} className="text-slate-400" />
                        <span>참고 및 유의사항</span>
                    </div>
                    <p>
                        본 자료는 네이버 증권 리서치에 공개된 증권사 리포트를 요약·정리한 투자 참고용 정보입니다.
                        특정 종목의 매수·매도를 권유하지 않으며, 모든 투자 판단과 책임은 투자자 본인에게 있습니다.
                    </p>
                </div>
            </div>
        </div>
    );
};

export default DailyReportMagazine;
