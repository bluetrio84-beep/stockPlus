import React from 'react';
import { Home, Search, Newspaper } from 'lucide-react';
import classNames from 'classnames';

/**
 * 모바일 화면 하단에 고정되는 네비게이션 바 컴포넌트입니다.
 * 대시보드(Home), 검색(Search), 뉴스(News) 탭 간의 전환을 담당합니다.
 */
const MobileNav = ({ activeTab, setActiveTab }) => {
  const tabs = [
    { id: 'home', icon: Home, label: '대시보드' },
    { id: 'watchlist', icon: Search, label: '종목검색' },
    { id: 'news', icon: Newspaper, label: '뉴스' },
  ];

  return (
    <div className="shrink-0 h-11 bg-[var(--theme-header)] border-b border-[var(--theme-border)] flex justify-around items-center px-2 md:hidden transition-colors duration-500">
      {tabs.map(tab => {
        const Icon = tab.icon;
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={classNames(
              "flex-1 flex items-center justify-center gap-1.5 h-8 rounded-lg transition-all active:scale-95",
              isActive ? "bg-[var(--theme-point)]/15 text-[var(--theme-point)]" : "text-slate-500"
            )}
          >
            <Icon size={15} />
            <span className="text-[11px] font-black tracking-tight">
              {tab.label}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default MobileNav;
