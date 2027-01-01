import React from 'react';
import { ExternalLink, FileText, Loader2 } from 'lucide-react';
import classNames from 'classnames';

const toneClass = (tone) => {
  switch (tone) {
    case 'danger':
      return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
    case 'positive':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'info':
      return 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30';
    case 'warn':
      return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
    default:
      return 'bg-slate-500/15 text-slate-400 border-slate-500/30';
  }
};

const DisclosureTable = ({ items = [], loading = false }) => {
  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-400 gap-2 text-xs font-bold">
        <Loader2 className="animate-spin text-[var(--theme-point)]" size={20} />
        공시 불러오는 중...
      </div>
    );
  }

  if (!items || items.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-slate-500 gap-2 text-xs font-bold p-6 text-center">
        <FileText size={28} className="opacity-40" />
        <span>표시할 공식 공시 내역이 없습니다.</span>
        <span className="text-[11px] font-medium text-slate-600">해외 지수·ETF 일부 종목은 공시 미제공일 수 있습니다.</span>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-[var(--theme-border)]">
      {items.map((item, idx) => (
        <a
          key={item.id || `${idx}-${item.datetime}`}
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-start gap-2.5 px-3 py-2.5 hover:bg-[var(--theme-bg)]/60 transition-colors group"
        >
          <span className={classNames('shrink-0 mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-black border whitespace-nowrap', toneClass(item.tone))}>
            {item.tag || '공시'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-[var(--theme-text)] group-hover:text-[var(--theme-point)] transition-colors leading-snug break-words">
              {item.title}
            </div>
            <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-500 font-mono">
              <span>{item.datetime}</span>
              <span>·</span>
              <span>{item.author || 'DART'}</span>
            </div>
          </div>
          <ExternalLink size={13} className="shrink-0 mt-1 text-slate-500 group-hover:text-[var(--theme-point)] transition-colors" />
        </a>
      ))}
    </div>
  );
};

export default DisclosureTable;
