import React from 'react';
import { Newspaper, ExternalLink } from 'lucide-react';

/**
 * 네이버 증권 오늘의 주요뉴스를 목록 형태로 보여주는 컴포넌트입니다.
 */
const NewsFeed = ({ news }) => {
    const safeNews = Array.isArray(news) ? news : [];

    return (
        <div className="flex flex-col h-full bg-[var(--theme-header)] overflow-hidden">
            {/* 헤더 섹션 */}
            <div className="p-3.5 border-b border-[var(--theme-border)] bg-[var(--theme-header)] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                    <Newspaper className="text-emerald-400" size={16} />
                    <h3 className="font-bold text-[var(--theme-text)] text-sm">오늘의 증시 주요뉴스</h3>
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        네이버 증권
                    </span>
                </div>
                {safeNews.length > 0 && (
                    <span className="text-[10px] text-slate-400 tabular-nums">{safeNews.length}건</span>
                )}
            </div>

            {/* 뉴스 리스트 영역 */}
            <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-[var(--theme-border)]/70">
                {safeNews.length > 0 ? (
                    safeNews.map((item, idx) => (
                        <a
                            key={item.link || idx}
                            href={item.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-start justify-between gap-3 p-3.5 hover:bg-[var(--theme-bg)]/50 transition-colors group"
                        >
                            <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="flex items-start gap-1.5">
                                    <h4 className="text-xs font-bold text-[var(--theme-text)] leading-snug group-hover:text-emerald-400 transition-colors line-clamp-2">
                                        {item.title}
                                    </h4>
                                    <ExternalLink size={11} className="text-slate-500 group-hover:text-emerald-400 shrink-0 mt-0.5 transition-colors" />
                                </div>
                                {item.summary && (
                                    <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                                        {item.summary}
                                    </p>
                                )}
                                <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-medium">
                                    {item.press && <span className="text-slate-300 font-semibold">{item.press}</span>}
                                    {item.press && item.publishedAt && <span>·</span>}
                                    {item.publishedAt && <span className="tabular-nums">{item.publishedAt}</span>}
                                </div>
                            </div>
                            {item.thumbUrl && (
                                <img
                                    src={item.thumbUrl}
                                    alt=""
                                    loading="lazy"
                                    className="w-16 h-12 rounded-lg object-cover shrink-0 border border-[var(--theme-border)]/60 bg-slate-900"
                                />
                            )}
                        </a>
                    ))
                ) : (
                    <div className="flex flex-col items-center justify-center h-40 text-slate-600">
                        <p className="text-xs">주요뉴스를 불러오는 중입니다...</p>
                    </div>
                )}
            </div>
        </div>
    );
};

export default NewsFeed;