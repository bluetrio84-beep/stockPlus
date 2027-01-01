import React, { useState, useEffect, useRef, useCallback } from 'react';
import { fetchWatchlist, addToWatchlist, deleteFromWatchlist, deleteAllFromWatchlist, searchStocks, fetchStockChart, fetchStockPrice, fetchRecentNews, fetchKisVtsDashboard, fetchMarketInsight, refreshMarketInsight, fetchSpecialReport, toggleFavorite, fetchTopRankings } from '../api/stockApi';
import classNames from 'classnames';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';

import Dashboard_Desktop from './Dashboard_Desktop';
import Dashboard_Mobile from './Dashboard_Mobile';

function Dashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const { stockName: passedName } = location.state || {}; // [v16.40.2] 전달받은 이름 확보
  const { stockCode: stockCodeFromUrl } = useParams();

  // 모든 useState 상태 변수를 최상단에 선언하여 TDZ(Temporal Dead Zone) ReferenceError 방지
  const [displayStocks, setDisplayStocks] = useState([]);
  const [news, setNews] = useState([]);
  const [kisVtsData, setKisVtsData] = useState(null);
  const [marketInsight, setMarketInsight] = useState('');
  const [isRefreshingInsight, setIsRefreshingInsight] = useState(false);
  const [specialReport, setSpecialReport] = useState('');
  const [rankings, setRankings] = useState([]);
  const [selectedStock, setSelectedStock] = useState(null);
  const [activeTab, setActiveTab] = useState('home'); 
  const [watchlistSubTab, setWatchlistSubTab] = useState('list');
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [globalMarketMode, setGlobalMarketMode] = useState('UN');
  const [activeWatchlistTab, setActiveWatchlistTab] = useState(1);
  const [currentPeriod, setCurrentPeriod] = useState('1D');
  const [isLoading, setIsLoading] = useState(true);
  const [showDetailPopup, setShowDetailPopup] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const searchTimeoutRef = useRef(null);
  const stockUpdatesBuffer = useRef(new Map());
  const watchlistLoadSeqRef = useRef(0);

  const handleRefreshInsight = async () => {
      setIsRefreshingInsight(true);
      try {
          const newInsight = await refreshMarketInsight();
          if (newInsight) setMarketInsight(newInsight);
      } catch (e) {
          console.error("Failed to refresh insight", e);
      } finally {
          setIsRefreshingInsight(false);
      }
  };

  // [v16.73] 내비게이션 시 이름과 코드를 즉시 차트에 박아넣는 초기화 로직 (URL 파라미터 및 쿼리스트링 동시 지원)
  useEffect(() => {
    const queryParams = new URLSearchParams(location.search);
    const targetCode = stockCodeFromUrl || queryParams.get('code');
    const defaultIndexName = targetCode === '0001' ? '코스피' : (targetCode === '1001' ? '코스닥' : (targetCode === '2001' ? '코스피 200' : null));
    const targetName = passedName || queryParams.get('name') || defaultIndexName;

    if (targetCode) {
      const isIndex = targetCode === '0001' || targetCode === '1001' || targetCode === '2001';
      const isMacro = targetCode?.startsWith('FX_') || targetCode?.startsWith('CM_');
      const targetExchange = isIndex ? 'IDX' : (isMacro ? 'FX' : globalMarketMode);

      setSelectedStock(prev => {
        if (prev && prev.code === targetCode && prev.chartData && prev.chartData.length > 0) return prev;
        return {
          id: targetCode,
          code: targetCode,
          name: targetName || prev?.name || targetCode,
          exchangeCode: targetExchange,
          chartData: []
        };
      });
      setActiveTab('home');
    }
  }, [stockCodeFromUrl, passedName, location.search, globalMarketMode]);

  // [v13.9] URL 파라미터 기반 탭 설정 로직
  useEffect(() => {
    const queryParams = new URLSearchParams(location.search);
    const tab = queryParams.get('tab');
    if (tab === 'ai') {
      setActiveTab('ai');
    } else if (tab === 'watchlist') {
      setActiveTab('watchlist');
    }
  }, [location]);

  const renderHighlightParts = (str) => {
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

  const renderFormattedText = (text) => {
    if (!text) return null;
    const lines = text.split('\n').filter(line => line.trim() !== '');
    return lines.map((line, index) => {
      const trimmed = line.trim();
      const numMatch = trimmed.match(/^(\d+)\.\s*(.*)$/);
      if (numMatch) {
        return (
          <div key={index} className="mb-2.5 last:mb-0 flex items-start gap-2.5 p-2 rounded-lg bg-[var(--theme-bg)]/45 border border-[var(--theme-border)]/50">
            <span className="w-5 h-5 rounded-md bg-[var(--theme-point)]/15 text-[var(--theme-point)] font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
              {numMatch[1]}
            </span>
            <span className="text-[var(--theme-text)]/90 font-medium text-[12.5px] leading-relaxed">
              {renderHighlightParts(numMatch[2])}
            </span>
          </div>
        );
      }
      return (
        <div key={index} className="mb-2 last:mb-0 pl-1">
          <span className="text-[var(--theme-text)]/90 font-medium text-[12.5px] leading-relaxed">
            {renderHighlightParts(trimmed)}
          </span>
        </div>
      );
    });
  };

  const loadChartForPeriod = useCallback(async (stockCode, market, period) => {
    if (!stockCode) return;
    try {
        const newChartData = await fetchStockChart(stockCode, market, period);
        setSelectedStock(prev => {
            if (prev && prev.code === stockCode) {
                return { ...prev, chartData: newChartData || [], lastLoadedPeriod: period, exchangeCode: market };
            }
            return prev;
        });
        setDisplayStocks(prevList => prevList.map(s => 
            s.code === stockCode 
                ? { ...s, chartData: newChartData || [], lastLoadedPeriod: period, exchangeCode: market } 
                : s
        ));
    } catch (e) { console.error("Chart load failed", e); }
  }, []);

  const loadWatchlist = useCallback(async (market, groupId) => {
    const seq = ++watchlistLoadSeqRef.current;
    setIsLoading(true);
    try {
        const dbWatchlist = await fetchWatchlist(groupId);
        if (seq !== watchlistLoadSeqRef.current) return;
        if (dbWatchlist && dbWatchlist.length > 0) {
          // [v62.13] 목록을 즉시 먼저 표시하고 시세는 60ms 단위로 묶어 도착하는 즉시 채움 (58종목 블로킹 제거)
          const initialRows = dbWatchlist.map((w) => ({
            ...w,
            id: w.stockCode,
            code: w.stockCode,
            name: w.stockName,
            marketType: w.marketType,
            exchangeCode: market,
            exchangeName: market === 'NX' ? 'NXT' : (market === 'UN' ? 'UN' : 'KRX'),
            price: 0,
            change: 0,
            changeRate: 0,
            priceSign: '3',
            volume: '-',
            isExpected: false,
            open: 0, high: 0, low: 0,
            prevClose: 0, marketCap: 0, listedShares: 0,
            high52w: 0, low52w: 0,
            chartData: [],
          }));
          setDisplayStocks(initialRows);
          setIsLoading(false);

          const pendingUpdates = new Map();
          let flushTimer = null;
          const flushUpdates = () => {
            flushTimer = null;
            if (seq !== watchlistLoadSeqRef.current || pendingUpdates.size === 0) return;
            const snapshot = new Map(pendingUpdates);
            pendingUpdates.clear();
            setDisplayStocks(prevList => prevList.map(s => {
              const p = snapshot.get(s.code);
              return p ? { ...s, ...p } : s;
            }));
            if (stockCodeFromUrl && snapshot.has(stockCodeFromUrl)) {
              const p = snapshot.get(stockCodeFromUrl);
              setSelectedStock(prev => (prev && prev.code === stockCodeFromUrl)
                ? { ...prev, ...p, chartData: prev.chartData || [] }
                : prev);
            }
          };

          const hasUrlInList = stockCodeFromUrl && dbWatchlist.some(w => w.stockCode === stockCodeFromUrl);
          if (stockCodeFromUrl && !hasUrlInList) {
              const isIndex = stockCodeFromUrl === '0001' || stockCodeFromUrl === '1001' || stockCodeFromUrl === '2001';
              const isMacro = stockCodeFromUrl.startsWith('FX_') || stockCodeFromUrl.startsWith('CM_');
              const reqMarket = isIndex ? 'IDX' : (isMacro ? 'FX' : market);
              const defaultIndexName = stockCodeFromUrl === '0001' ? '코스피' : (stockCodeFromUrl === '1001' ? '코스닥' : null);

              fetchStockPrice(stockCodeFromUrl, reqMarket).then(priceData => {
                  if (seq !== watchlistLoadSeqRef.current || !priceData) return;
                  setSelectedStock(prev => ({
                      ...prev,
                      id: stockCodeFromUrl,
                      code: stockCodeFromUrl,
                      name: passedName || priceData.stockName || priceData.name || defaultIndexName || prev?.name || stockCodeFromUrl,
                      price: parseFloat(priceData.currentPrice) || 0,
                      change: parseFloat(priceData.change) || 0,
                      changeRate: parseFloat(priceData.changeRate) || 0,
                      priceSign: priceData.priceSign || '3',
                      volume: priceData.volume || '-',
                      marketName: priceData.marketName,
                      indexName: priceData.indexName,
                      stockStatus: priceData.stockStatus,
                      marketWarning: priceData.marketWarning,
                      exchangeCode: reqMarket,
                      open: parseFloat(priceData.open) || 0,
                      high: parseFloat(priceData.high) || 0,
                      low: parseFloat(priceData.low) || 0,
                      prevClose: parseFloat(priceData.prevClose) || 0,
                      marketCap: parseFloat(priceData.marketCap) || 0,
                      listedShares: parseFloat(priceData.listedShares) || 0,
                      high52w: parseFloat(priceData.high52w) || 0,
                      low52w: parseFloat(priceData.low52w) || 0,
                      chartData: prev?.chartData || []
                  }));
              }).catch(() => {});
          }

          await Promise.allSettled(
            dbWatchlist.map(async (w) => {
              const priceData = await fetchStockPrice(w.stockCode, market);
              if (seq !== watchlistLoadSeqRef.current || !priceData) return;
              pendingUpdates.set(w.stockCode, {
                stockStatus: priceData?.stockStatus,
                marketWarning: priceData?.marketWarning,
                marketName: priceData?.marketName,
                indexName: priceData?.indexName,
                price: parseFloat(priceData?.currentPrice) || 0,
                change: parseFloat(priceData?.change) || 0,
                changeRate: parseFloat(priceData?.changeRate) || 0,
                priceSign: priceData?.priceSign || '3',
                volume: priceData?.volume || '-',
                isExpected: priceData?.isExpected || false,
                open: priceData?.open || 0, high: priceData?.high || 0, low: priceData?.low || 0,
                prevClose: priceData?.prevClose || 0, marketCap: priceData?.marketCap || 0, listedShares: priceData?.listedShares || 0,
                high52w: priceData?.high52w || 0, low52w: priceData?.low52w || 0,
              });
              if (!flushTimer) {
                flushTimer = setTimeout(flushUpdates, 60);
              }
            })
          );
          if (flushTimer) clearTimeout(flushTimer);
          flushUpdates();
          return;
        } else {
            setDisplayStocks([]);
            // [v18.0] 관심종목이 아예 비어있어도 URL 파라미터가 있으면 로드 시도 (v16.40.2 이름 보호)
            if (stockCodeFromUrl) {
                const isIndex = stockCodeFromUrl === '0001' || stockCodeFromUrl === '1001' || stockCodeFromUrl === '2001';
                const isMacro = stockCodeFromUrl.startsWith('FX_') || stockCodeFromUrl.startsWith('CM_');
                const reqMarket = isIndex ? 'IDX' : (isMacro ? 'FX' : market);
                const defaultIndexName = stockCodeFromUrl === '0001' ? '코스피' : (stockCodeFromUrl === '1001' ? '코스닥' : null);

                fetchStockPrice(stockCodeFromUrl, reqMarket).then(priceData => {
                    if (priceData) {
                        setSelectedStock(prev => ({
                            ...prev,
                            id: stockCodeFromUrl, 
                            code: stockCodeFromUrl, 
                            name: passedName || priceData.stockName || priceData.name || defaultIndexName || prev?.name || stockCodeFromUrl,
                            price: parseFloat(priceData.currentPrice) || 0,
                            change: parseFloat(priceData.change) || 0,
                            changeRate: parseFloat(priceData.changeRate) || 0,
                            priceSign: priceData.priceSign || '3',
                            volume: priceData.volume || '-',
                            marketName: priceData.marketName,
                            indexName: priceData.indexName,
                            stockStatus: priceData.stockStatus,
                            marketWarning: priceData.marketWarning,
                            exchangeCode: reqMarket, 
                            chartData: prev?.chartData || [],
                            open: parseFloat(priceData.open) || 0,
                            high: parseFloat(priceData.high) || 0,
                            low: parseFloat(priceData.low) || 0,
                            prevClose: parseFloat(priceData.prevClose) || 0,
                            marketCap: parseFloat(priceData.marketCap) || 0,
                            listedShares: parseFloat(priceData.listedShares) || 0,
                            high52w: parseFloat(priceData.high52w) || 0,
                            low52w: parseFloat(priceData.low52w) || 0
                        }));
                    }
                });
            }
        }
    } catch (e) { console.error("Watchlist load failed", e); }
    setIsLoading(false);
  }, [stockCodeFromUrl, globalMarketMode, activeWatchlistTab]);

  useEffect(() => { loadWatchlist(globalMarketMode, activeWatchlistTab); }, [globalMarketMode, activeWatchlistTab, loadWatchlist]);

  useEffect(() => {
    const onWatchlistUpdated = (e) => {
      const targetGroup = e?.detail?.groupId;
      if (targetGroup) {
        setActiveWatchlistTab(targetGroup);
      }
      loadWatchlist(globalMarketMode, targetGroup || activeWatchlistTab);
    };
    window.addEventListener('watchlist-updated', onWatchlistUpdated);
    return () => window.removeEventListener('watchlist-updated', onWatchlistUpdated);
  }, [globalMarketMode, activeWatchlistTab, loadWatchlist]);

  useEffect(() => {
    if (stockCodeFromUrl && displayStocks.length > 0) {
      const target = displayStocks.find(s => s.code === stockCodeFromUrl);
      if (target && (!selectedStock || selectedStock.code !== target.code)) {
          setSelectedStock({ ...target, exchangeCode: globalMarketMode });
      }
    }
  }, [stockCodeFromUrl, displayStocks, globalMarketMode]);

  useEffect(() => {
    if (selectedStock) {
        const isIndex = selectedStock.code === '0001' || selectedStock.code === '1001' || selectedStock.code === '2001';
        const isMacro = selectedStock.code?.startsWith('FX_') || selectedStock.code?.startsWith('CM_');
        if (!isIndex && !isMacro) {
            setSelectedStock(prev => ({ ...prev, exchangeCode: globalMarketMode }));
        }
    }
  }, [globalMarketMode]);

  useEffect(() => {
    if (selectedStock?.code) {
        const isIndex = selectedStock.code === '0001' || selectedStock.code === '1001' || selectedStock.code === '2001';
        const isMacro = selectedStock.code?.startsWith('FX_') || selectedStock.code?.startsWith('CM_');
        const targetExchange = isIndex ? 'IDX' : (isMacro ? 'FX' : globalMarketMode);

        const needsLoad = !selectedStock.lastLoadedPeriod || 
                          selectedStock.lastLoadedPeriod !== currentPeriod || 
                          (!isIndex && !isMacro && selectedStock.exchangeCode !== globalMarketMode) ||
                          (!selectedStock.chartData || (selectedStock.chartData.length === 0 && selectedStock.lastLoadedPeriod !== currentPeriod));

        if (needsLoad) loadChartForPeriod(selectedStock.code, targetExchange, currentPeriod);
    }
  }, [selectedStock?.code, selectedStock?.lastLoadedPeriod, selectedStock?.exchangeCode, currentPeriod, globalMarketMode, loadChartForPeriod]);

  useEffect(() => {
    const loadData = () => {
        fetchRecentNews().then(data => {
            if (data && Array.isArray(data) && data.length > 0) {
                setNews(data);
            }
        }).catch(() => {});
        fetchKisVtsDashboard().then(data => {
            if (data) setKisVtsData(data);
        }).catch(() => {});
        fetchMarketInsight().then(data => {
            if (data) setMarketInsight(data);
        }).catch(() => {});
        fetchSpecialReport().then(data => {
            if (data) setSpecialReport(data);
        }).catch(() => {});
        fetchTopRankings().then(data => {
            if (data && data.length > 0) setRankings(data);
        }).catch(() => {}); 
    };
    loadData();

    // [v15.8] 모바일 백그라운드 복구 (Wake-up) 로직
    const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
            console.log(">>> [Wake-up] 사용자가 돌아왔습니다. 실시간 데이터를 동기화합니다.");
            loadWatchlist(globalMarketMode, activeWatchlistTab);
            loadData();
        }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    const interval = setInterval(loadData, 60000);
    
    return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        clearInterval(interval);
    };
  }, [loadWatchlist, globalMarketMode, activeWatchlistTab]);

  useEffect(() => {
    const eventSource = new EventSource('/api/sse/stocks');
    eventSource.addEventListener('priceUpdate', (e) => {
        try {
            let updates = JSON.parse(e.data);
            if (!Array.isArray(updates)) updates = [updates];
            updates.forEach(upd => stockUpdatesBuffer.current.set(`${upd.stockCode}-${upd.exchangeCode || 'J'}`, upd));
        } catch (err) {}
    });
    const flushInterval = setInterval(() => {
        if (stockUpdatesBuffer.current.size === 0) return;
        const updates = new Map(stockUpdatesBuffer.current);
        stockUpdatesBuffer.current.clear();
        setDisplayStocks(prev => prev.map(s => {
            let u = updates.get(`${s.code}-${s.exchangeCode}`);
            if (!u && s.exchangeCode === 'UN') u = updates.get(`${s.code}-J`) || updates.get(`${s.code}-NX`);
            return u ? { ...s, ...u, price: parseFloat(u.currentPrice), change: parseFloat(u.change), changeRate: parseFloat(u.changeRate) } : s;
        }));
        setSelectedStock(prev => {
            if (!prev) return null;
            let u = updates.get(`${prev.code}-${prev.exchangeCode}`);
            if (!u && prev.exchangeCode === 'UN') u = updates.get(`${prev.code}-J`) || updates.get(`${prev.code}-NX`);
            return u ? { ...prev, ...u, price: parseFloat(u.currentPrice), change: parseFloat(u.change), changeRate: parseFloat(u.changeRate) } : prev;
        });
    }, 200);
    return () => { eventSource.close(); clearInterval(flushInterval); };
  }, []);

  const handleSearch = (keyword) => {
    setSearchKeyword(keyword);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    if (!keyword.trim()) { setSearchResults([]); return; }
    searchTimeoutRef.current = setTimeout(async () => {
        const results = await searchStocks(keyword);
        setSearchResults(results);
    }, 300);
  };

  const handleSearchResultClick = async (stock) => {
    await addToWatchlist({ ...stock, exchangeCode: globalMarketMode, groupId: activeWatchlistTab, isFavorite: false });
    await loadWatchlist(globalMarketMode, activeWatchlistTab);
    setSearchKeyword(''); setSearchResults([]); setShowMobileSearch(false);
  };

  const confirmDelete = (e, target) => {
      if (e) e.stopPropagation();
      setDeleteTarget(target);
      setShowDeleteConfirm(true);
  };

  const executeDelete = async () => {
      try {
          if (deleteTarget === 'ALL') await deleteAllFromWatchlist(activeWatchlistTab);
          else if (deleteTarget) await deleteFromWatchlist(deleteTarget, activeWatchlistTab);
          await loadWatchlist(globalMarketMode, activeWatchlistTab);
      } catch (err) {} finally { setShowDeleteConfirm(false); setDeleteTarget(null); }
  };

  const handleToggleFavorite = (stockCode, exchangeCode, isFav) => {
      setDisplayStocks(prev => prev.map(x => x.code === stockCode ? { ...x, isFavorite: isFav } : x));
      toggleFavorite(stockCode, activeWatchlistTab, isFav);
  };

  return (
    <div className="flex flex-col w-full h-full relative overflow-hidden bg-[var(--theme-bg)] transition-colors duration-500">
        <Dashboard_Desktop 
            displayStocks={displayStocks} selectedStock={selectedStock} marketInsight={marketInsight} news={news} rankings={rankings} kisVtsData={kisVtsData}
            searchKeyword={searchKeyword} searchResults={searchResults} isEditMode={isEditMode} globalMarketMode={globalMarketMode}
            activeWatchlistTab={activeWatchlistTab} currentPeriod={currentPeriod} handleSearch={handleSearch}
            handleSearchResultClick={handleSearchResultClick} confirmDelete={confirmDelete} setGlobalMarketMode={setGlobalMarketMode}
            setIsEditMode={setIsEditMode} setActiveWatchlistTab={setActiveWatchlistTab} setCurrentPeriod={setCurrentPeriod}
            renderFormattedText={renderFormattedText} navigate={navigate} onToggleFavorite={handleToggleFavorite}
            onRefreshInsight={handleRefreshInsight} isRefreshingInsight={isRefreshingInsight}
        />
        <Dashboard_Mobile 
            activeTab={activeTab} setActiveTab={setActiveTab} watchlistSubTab={watchlistSubTab} setWatchlistSubTab={setWatchlistSubTab}
            marketInsight={marketInsight} displayStocks={displayStocks} rankings={rankings} isEditMode={isEditMode}
            searchKeyword={searchKeyword} searchResults={searchResults} showMobileSearch={showMobileSearch} setShowMobileSearch={setShowMobileSearch}
            selectedStock={selectedStock} currentPeriod={currentPeriod} showDetailPopup={showDetailPopup} setShowDetailPopup={setShowDetailPopup}
            specialReport={specialReport} news={news} kisVtsData={kisVtsData} globalMarketMode={globalMarketMode} activeWatchlistTab={activeWatchlistTab}
            stockCodeFromUrl={stockCodeFromUrl} handleSearch={handleSearch} handleSearchResultClick={handleSearchResultClick}
            confirmDelete={confirmDelete} setGlobalMarketMode={setGlobalMarketMode} setIsEditMode={setIsEditMode}
            setActiveWatchlistTab={setActiveWatchlistTab} setCurrentPeriod={setCurrentPeriod} navigate={navigate}
            renderFormattedText={renderFormattedText} onToggleFavorite={handleToggleFavorite}
            onRefreshInsight={handleRefreshInsight} isRefreshingInsight={isRefreshingInsight}
        />
        {showDeleteConfirm && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
                <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden text-center p-6 transition-colors duration-500">
                    <div className="w-12 h-12 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-4"><AlertTriangle className="text-red-500" size={24} /></div>
                    <h3 className="text-lg font-bold text-white mb-2">{deleteTarget === 'ALL' ? `전체 삭제` : '관심종목 삭제'}</h3>
                    <p className="text-sm text-slate-400 mb-6">{deleteTarget === 'ALL' ? `관심 그룹의 모든 종목을 삭제하시겠습니까?` : '선택한 종목을 삭제하시겠습니까?'}</p>
                    <div className="flex gap-3"><button onClick={() => setShowDeleteConfirm(false)} className="flex-1 py-3 bg-[var(--theme-bg)] text-slate-300 font-bold rounded-xl border border-[var(--theme-border)]">취소</button><button onClick={executeDelete} className="flex-1 py-3 bg-red-600 text-white font-bold rounded-xl">삭제</button></div>
                </div>
            </div>
        )}
    </div>
  );
}

export default Dashboard;
