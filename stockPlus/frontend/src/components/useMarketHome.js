import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    fetchStockPrice,
    fetchStockChart,
    fetchMarketInsightDetail,
    refreshMarketInsight,
    fetchNaverMainNews,
    fetchNaverRealEstateNews,
    fetchRealEstateSummary,
    fetchRealEstateRankings,
    fetchMarketCapRankings,
    fetchMarketCalendarDisclosures
} from '../api/stockApi';

export const MARKET_HOME_SYMBOLS = {
    korea: [
        { code: '0001', exchange: 'IDX', label: '코스피', subLabel: 'KOSPI', unit: '' },
        { code: '1001', exchange: 'IDX', label: '코스닥', subLabel: 'KOSDAQ', unit: '' },
    ],
    us: [
        { code: 'US_SP500', exchange: 'US_IDX', label: 'S&P 500', subLabel: '미국 대형주', unit: '' },
        { code: 'US_NASDAQ', exchange: 'US_IDX', label: '나스닥', subLabel: 'NASDAQ', unit: '' },
        { code: 'US_DOW', exchange: 'US_IDX', label: '다우존스', subLabel: 'DOW 30', unit: '' },
        { code: 'US_SOX', exchange: 'US_IDX', label: '필라델피아 반도체', subLabel: 'SOX', unit: '' },
    ],
    macro: [
        { code: 'FX_USDKRW', exchange: 'FX', label: '원/달러', subLabel: 'USD/KRW', unit: '원' },
        { code: 'FX_JPYKRW', exchange: 'FX', label: '원/엔 (100엔)', subLabel: 'JPY/KRW', unit: '원' },
        { code: 'CM_GOLD', exchange: 'COMMODITY', label: '국제금', subLabel: 'GOLD (oz)', unit: '$' },
        { code: 'CM_WTI', exchange: 'COMMODITY', label: 'WTI 유가', subLabel: 'CRUDE OIL', unit: '$' },
        { code: 'US_10Y', exchange: 'BOND', label: '미 국채 10년', subLabel: 'US 10Y', unit: '%' },
        { code: 'CR_BTC', exchange: 'CRYPTO', label: '비트코인', subLabel: 'BTC/USD', unit: '$' },
    ]
};

export const ALL_HOME_SYMBOLS = [
    ...MARKET_HOME_SYMBOLS.korea,
    ...MARKET_HOME_SYMBOLS.us,
    ...MARKET_HOME_SYMBOLS.macro,
];

export const useMarketHome = () => {
    const navigate = useNavigate();
    const [prices, setPrices] = useState({});
    const [selectedSymbol, setSelectedSymbol] = useState(MARKET_HOME_SYMBOLS.korea[0]);
    const [chartData, setChartData] = useState([]);
    const [chartType, setChartType] = useState('area'); // 'area' | 'candle'
    const [isChartLoading, setIsChartLoading] = useState(true);
    const [insight, setInsight] = useState(null);
    const [news, setNews] = useState([]);
    const [realEstateNews, setRealEstateNews] = useState([]);
    const [newsTab, setNewsTab] = useState('stock'); // 'stock' | 'realestate'
    const [realEstateSummary, setRealEstateSummary] = useState(null);
    const [realEstateTop, setRealEstateTop] = useState([]);
    const [topLeaders, setTopLeaders] = useState([]);
    const [topSectors, setTopSectors] = useState([]);
    const [latestMagazine, setLatestMagazine] = useState(null);
    const [calendarEvents, setCalendarEvents] = useState([]);
    const [lastUpdated, setLastUpdated] = useState(null);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isRefreshingInsight, setIsRefreshingInsight] = useState(false);

    const loadAllPrices = useCallback(async () => {
        try {
            const results = await Promise.all(
                ALL_HOME_SYMBOLS.map(async (item) => {
                    try {
                        const res = await fetchStockPrice(item.code, item.exchange);
                        return [item.code, res];
                    } catch {
                        return [item.code, null];
                    }
                })
            );
            const nextMap = {};
            results.forEach(([code, data]) => {
                if (data && data.currentPrice && data.currentPrice !== '0') {
                    nextMap[code] = data;
                }
            });
            setPrices((prev) => ({ ...prev, ...nextMap }));
            setLastUpdated(new Date());
        } catch (e) {
            console.error('MarketHome price load error:', e);
        }
    }, []);

    const loadSelectedChart = useCallback(async (symbolObj) => {
        if (!symbolObj) return;
        setIsChartLoading(true);
        try {
            const data = await fetchStockChart(symbolObj.code, symbolObj.exchange, '1D');
            setChartData(Array.isArray(data) ? data : []);
        } catch (e) {
            console.error('MarketHome chart load error:', e);
            setChartData([]);
        } finally {
            setIsChartLoading(false);
        }
    }, []);

    const loadContextPanels = useCallback(async () => {
        // [v62.11] 느린 패널이 빠른 패널(주요뉴스·AI 인사이트·캘린더)을 블로킹하지 않도록 응답 도착 즉시 개별 반영
        const tasks = [
            fetchMarketInsightDetail()
                .then((val) => { if (val) setInsight(val); })
                .catch(() => {}),
            fetchNaverMainNews(8)
                .then((val) => { if (Array.isArray(val)) setNews(val.slice(0, 8)); })
                .catch(() => {}),
            fetchNaverRealEstateNews(8)
                .then((val) => { if (Array.isArray(val)) setRealEstateNews(val.slice(0, 8)); })
                .catch(() => {}),
            fetchRealEstateSummary('KB', 'WEEKLY', '')
                .then((val) => { if (val) setRealEstateSummary(val); })
                .catch(() => {}),
            fetchRealEstateRankings('KB', 'WEEKLY', '', 'ALL', 'UP', 5)
                .then((val) => { if (Array.isArray(val)) setRealEstateTop(val); })
                .catch(() => {}),
            fetchMarketCapRankings('KOSPI', 'marketValue', 1, 5, true)
                .then((val) => {
                    if (Array.isArray(val?.stocks)) setTopLeaders(val.stocks.slice(0, 5));
                    else if (Array.isArray(val?.rankings)) setTopLeaders(val.rankings.slice(0, 5));
                    else if (Array.isArray(val)) setTopLeaders(val.slice(0, 5));
                })
                .catch(() => {}),
            fetchMarketCalendarDisclosures()
                .then((val) => { if (Array.isArray(val?.calendar)) setCalendarEvents(val.calendar.slice(0, 6)); })
                .catch(() => {}),
            (async () => {
                const token = localStorage.getItem('token');
                if (!token) return;
                const res = await fetch('/api/admin/magazine', { headers: { Authorization: `Bearer ${token}` } });
                if (!res.ok) return;
                const data = await res.json();
                if (data?.found && data?.magazine) setLatestMagazine(data.magazine);
            })().catch(() => {}),
            (async () => {
                const token = localStorage.getItem('token');
                if (!token) return;
                const res = await fetch('/api/admin/intelligence/dashboard', { headers: { Authorization: `Bearer ${token}` } });
                if (!res.ok) return;
                const data = await res.json();
                if (Array.isArray(data?.heatmap)) {
                    const sorted = [...data.heatmap]
                        .filter((item) => item && item.industry_name)
                        .sort((a, b) => parseFloat(b.change_rate || 0) - parseFloat(a.change_rate || 0))
                        .slice(0, 5);
                    setTopSectors(sorted);
                }
            })().catch(() => {}),
        ];
        await Promise.allSettled(tasks);
    }, []);

    useEffect(() => {
        loadAllPrices();
        loadContextPanels();
        const timer = setInterval(loadAllPrices, 15000);
        return () => clearInterval(timer);
    }, [loadAllPrices, loadContextPanels]);

    useEffect(() => {
        loadSelectedChart(selectedSymbol);
    }, [selectedSymbol, loadSelectedChart]);

    const handleManualRefresh = async () => {
        setIsRefreshing(true);
        await Promise.all([loadAllPrices(), loadSelectedChart(selectedSymbol), loadContextPanels()]);
        setIsRefreshing(false);
    };

    const handleRefreshInsight = async () => {
        if (isRefreshingInsight) return;
        setIsRefreshingInsight(true);
        try {
            await refreshMarketInsight();
            const detail = await fetchMarketInsightDetail();
            if (detail) setInsight(detail);
        } catch (e) {
            console.error('MarketHome insight refresh error:', e);
        } finally {
            setIsRefreshingInsight(false);
        }
    };

    return {
        navigate,
        prices,
        selectedSymbol,
        setSelectedSymbol,
        chartData,
        chartType,
        setChartType,
        isChartLoading,
        insight,
        news,
        realEstateNews,
        newsTab,
        setNewsTab,
        realEstateSummary,
        realEstateTop,
        topLeaders,
        topSectors,
        latestMagazine,
        calendarEvents,
        lastUpdated,
        isRefreshing,
        handleManualRefresh,
        isRefreshingInsight,
        handleRefreshInsight
    };
};
