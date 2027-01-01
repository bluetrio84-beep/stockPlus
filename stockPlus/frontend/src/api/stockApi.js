/**
 * 주식, 뉴스, 대시보드 관련 API 호출을 담당하는 모듈입니다.
 * 인증 헤더 포함 및 에러 핸들링을 위한 공통 함수(safeFetch)를 사용합니다.
 */

// 인증 헤더(Authorization) 생성 헬퍼 함수
export const getAuthHeader = () => {
    const token = localStorage.getItem('token');
    if (token && token !== 'null' && token !== 'undefined' && token.length > 10) {
        return { 'Authorization': `Bearer ${token}` }; // JWT 토큰을 Bearer 타입으로 전송
    }
    return {};
};

// API 요청을 안전하게 수행하는 래퍼 함수 (공통 에러 처리 및 URL 보정)
async function safeFetch(url, options = {}) {
    const fullUrl = url.startsWith('/') ? url : `/${url}`;
    const headers = { ...getAuthHeader(), ...options.headers };
    
    console.log(`>>> [API CALL] ${options.method || 'GET'} ${fullUrl}`);
    // console.log(">>> [API HEADERS]", headers); // 보안상 필요 시에만 주석 해제

    try {
        const response = await fetch(fullUrl, { ...options, headers });

        if (!response.ok) {
            console.error(`>>> [API ERROR] ${response.status} ${fullUrl}`);
            return null;
        }

        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
            const data = await response.json();
            // console.log(`>>> [API SUCCESS] ${fullUrl}`, data);
            return data;
        }
        return await response.text();
    } catch (error) {
        console.error(`>>> [FETCH EXCEPTION] ${fullUrl}`, error);
        return null;
    }
}

// --- KIS API Proxy (주식 데이터) ---

// 종목 검색 API
export async function searchStocks(keyword) {
    const data = await safeFetch(`api/stocks/search?keyword=${encodeURIComponent(keyword)}`);
    if (!data || !Array.isArray(data)) return [];
    return data.map(item => ({
        code: item.stockCode,
        name: item.stockName,
        market: item.marketType,
        exchangeCode: item.exchangeCode
    }));
}

// 차트 데이터 조회 API
export async function fetchStockChart(stockCode, exchangeCode = 'J', period = '1D') {
    const data = await safeFetch(`api/dashboard/stocks/${stockCode}/chart?exchangeCode=${exchangeCode}&period=${period}`);
    return Array.isArray(data) ? data : [];
}

// 현재가 조회 API
export async function fetchStockPrice(stockCode, exchangeCode = 'J') {
    const data = await safeFetch(`api/dashboard/stocks/${stockCode}/price?exchangeCode=${exchangeCode}`);
    return data || {};
}

// 투자자별 매매동향 조회 API
export async function fetchStockInvestors(stockCode, exchangeCode = 'J') {
    const data = await safeFetch(`api/dashboard/stocks/${stockCode}/investors?exchangeCode=${exchangeCode}`);
    return data || { items: [] };
}

// 거래원(수급) 조회 API (v13 Daum 데이터)
export async function fetchStockTraders(stockCode) {
    const data = await safeFetch(`api/dashboard/stocks/${stockCode}/traders`);
    return data || null;
}

// 실시간 랭킹 조회 API (v13.5)
export async function fetchTopRankings() {
    const data = await safeFetch('api/dashboard/stocks/rankings/top');
    return data || [];
}

// --- Dashboard Backend API (뉴스 및 인사이트) ---

// 최신 뉴스 조회
export async function fetchRecentNews() {
    const data = await safeFetch('api/news/recent');
    return Array.isArray(data) ? data : [];
}

// 종합 시장 인사이트(AI 요약) 조회
export async function fetchMarketInsight() {
    const data = await safeFetch('api/dashboard/market-insight');
    return data || "AI Market Insight를 가져오는데 실패했습니다.";
}

// 종합 시장 인사이트 상세(차트·업종·심리·히스토리) 조회
export async function fetchMarketInsightDetail() {
    return await safeFetch('api/dashboard/market-insight/detail');
}

export async function fetchNaverMainNews(limit = 15) {
    return await safeFetch(`api/dashboard/naver-main-news?limit=${limit}`);
}

export async function fetchNaverRealEstateNews(limit = 8) {
    return await safeFetch(`api/dashboard/naver-realestate-news?limit=${limit}`);
}

// 관심 키워드 AI 심층 분석 조회
export async function analyzeKeyword(keyword, refresh = false) {
    return await safeFetch(`api/dashboard/keywords/analyze?keyword=${encodeURIComponent(keyword)}&refresh=${refresh}`);
}

// --- AI 자율 모의투자 (1,000만 원) API ---
export async function fetchPaperTradingDashboard() {
    return await safeFetch('api/paper-trading/dashboard');
}

export async function runAiPaperTrading() {
    return await safeFetch('api/paper-trading/run', { method: 'POST' });
}

export async function resetAiPaperTrading() {
    return await safeFetch('api/paper-trading/reset', { method: 'POST' });
}

export async function sellPaperTradingStock(stockCode) {
    return await safeFetch(`api/paper-trading/sell/${stockCode}`, { method: 'POST' });
}

export async function depositAiPaperTrading(amount) {
    return await safeFetch('api/paper-trading/deposit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount })
    });
}

// --- KIS 모의투자 실계좌 연동 API ---
export async function fetchKisVtsDashboard() {
    return await safeFetch('api/paper-trading/kis/dashboard');
}

export async function placeKisVtsOrder(orderPayload) {
    return await safeFetch('api/paper-trading/kis/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderPayload)
    });
}

export async function toggleKisVtsAutoTrade(enabled) {
    return await safeFetch('api/paper-trading/kis/auto-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled })
    });
}

export async function toggleKisVtsBuyHold(hold) {
    return await safeFetch('api/paper-trading/kis/buy-hold-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hold })
    });
}

export async function runKisVtsAutoTradeNow() {
    return await safeFetch('api/paper-trading/kis/run', { method: 'POST' });
}

export async function setKisVtsStockStyle(stockCode, style) {
    return await safeFetch('api/paper-trading/kis/stock-style', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stockCode, style })
    });
}

export async function fetchKisDailyHistory(startDate, endDate) {
    const params = new URLSearchParams();
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    return await safeFetch(`api/paper-trading/kis/daily-history?${params.toString()}`);
}

export async function fetchAiPerformanceReport() {
    return await safeFetch('api/admin/ai-performance-report');
}

export async function fetchMarketCalendarDisclosures() {
    return await safeFetch('api/dashboard/market-calendar-disclosures');
}

export async function fetchStockDisclosures(stockCode, pageSize = 30) {
    if (!stockCode) return [];
    const data = await safeFetch(`api/dashboard/stocks/${encodeURIComponent(stockCode)}/disclosures?pageSize=${pageSize}`);
    return Array.isArray(data) ? data : [];
}

export async function fetchEtfList() {
    return await safeFetch('api/dashboard/etf/list');
}

export async function fetchEtfRanking(type = 'priceTop') {
    return await safeFetch(`api/dashboard/etf/ranking?type=${encodeURIComponent(type)}`);
}

export async function fetchEtfDetail(stockCode) {
    if (!stockCode) return null;
    return await safeFetch(`api/dashboard/etf/${encodeURIComponent(stockCode)}/detail`);
}

// 종합 시장 인사이트(AI 요약) 수동 갱신 (Gemini 3.5 Flash 호출)
export async function refreshMarketInsight() {
    try {
        const response = await fetch('/api/dashboard/market-insight/refresh', { method: 'POST' });
        if (response.ok) {
            return await response.text();
        }
    } catch (e) {
        console.error("Refresh error:", e);
    }
    return null;
}

// 전담 AI 리포트(맞춤형 분석) 조회
export async function fetchSpecialReport() {
    const data = await safeFetch('api/dashboard/special-report');
    return data || "전담 AI 분석 리포트가 아직 생성되지 않았습니다.";
}

// 전담 AI 리포트(맞춤형 분석) 즉시 수동 갱신
export async function refreshSpecialReport() {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch('/api/dashboard/special-report/refresh', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        if (response.ok) {
            return await response.text();
        }
    } catch (e) {
        console.error("Refresh special report error:", e);
    }
    return null;
}

// 관심 종목 목록 조회
export async function fetchWatchlist(groupId = 1) {
    const data = await safeFetch(`api/dashboard/watchlist?groupId=${groupId}`);
    return Array.isArray(data) ? data : [];
}

// 관심 종목 추가
export async function addToWatchlist(stock) {
    const payload = {
        stockCode: stock.code || stock.stockCode,
        stockName: stock.name || stock.stockName,
        exchangeCode: stock.exchangeCode || 'J',
        groupId: stock.groupId || 1,
        isFavorite: stock.isFavorite || false
    };
    await safeFetch('api/dashboard/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

// --- AI Analysis (Streaming via SSE) ---
// 서버로부터 AI 분석 데이터를 스트리밍(SSE) 방식으로 받아옵니다.
export function fetchStockAnalysis(stockCode, onChunk) {
    const controller = new AbortController(); // 요청 취소를 위한 컨트롤러
    const signal = controller.signal;

    (async () => {
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(`/api/sse/stocks/${stockCode}/ai-analysis`, {
                method: 'GET', // SSE는 GET 방식 사용
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'text/event-stream', // 스트리밍 응답 요청 헤더
                },
                signal,
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();

            // 스트림 데이터 청크(Chunk) 단위로 읽기
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                
                const chunk = decoder.decode(value, { stream: true });
                // console.log("Stream Chunk:", chunk); // 디버깅용

                // 여러 줄로 올 수 있으므로 라인 단위로 분리 처리
                const lines = chunk.split('\n');
                for (const line of lines) {
                    const trimmedLine = line.trim();
                    if (!trimmedLine) continue;

                    let data = trimmedLine;
                    if (trimmedLine.startsWith('data:')) {
                        data = trimmedLine.slice(5).trim(); // 'data:' 접두어 제거
                    }

                    if (data === '[DONE]') return; // 스트림 종료 시그널

                    try {
                        // JSON 형식이면 파싱하여 텍스트 추출
                        if (data.startsWith('{')) {
                            const json = JSON.parse(data);
                            if (json.candidates && json.candidates[0]?.content?.parts?.[0]?.text) {
                                onChunk(json.candidates[0].content.parts[0].text); // 콜백 함수로 데이터 전달
                            } else {
                                onChunk(JSON.stringify(json)); 
                            }
                        } else {
                            // 일반 텍스트면 그대로 전달 (줄바꿈 복원)
                            onChunk(data + "\n");
                        }
                    } catch (e) {
                        onChunk(data + "\n");
                    }
                }
            }
        } catch (err) {
            if (err.name === 'AbortError') {
                console.log('Stream aborted');
            } else {
                console.error("Stream Error:", err);
                onChunk("\n[에러] 분석을 가져오는데 실패했습니다.\n" + err.message);
            }
        }
    })();

    return () => controller.abort(); // 정리(cleanup) 함수 반환 (컴포넌트 언마운트 시 호출)
}

// 관심 종목 삭제
export async function deleteFromWatchlist(stockCode, groupId = 1) {
    await safeFetch(`api/dashboard/watchlist/${stockCode}?groupId=${groupId}`, { method: 'DELETE' });
}

// 전체 관심 종목 삭제
export async function deleteAllFromWatchlist(groupId) {
    await safeFetch(`api/dashboard/watchlist/group/${groupId}`, { method: 'DELETE' });
}

// 즐겨찾기 설정 토글
export async function toggleFavorite(stockCode, groupId, isFavorite) {
    await safeFetch(`api/dashboard/watchlist/${stockCode}/favorite?groupId=${groupId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFavorite }),
    });
}

// --- Holdings API (보유 주식 관리) ---

export async function fetchPortfolioIntelligence() {
    const usrId = localStorage.getItem('usrId');
    if (!usrId) {
        console.error(">>> [AUTH ERROR] usrId not found in session.");
        return null;
    }
    return await safeFetch(`api/admin/portfolio/intelligence?usrid=${usrId}`);
}

export async function fetchHoldings() {
    const data = await safeFetch('api/holdings');
    return Array.isArray(data) ? data : [];
}

export async function fetchTradeHistory(stockCode) {
    const data = await safeFetch(`api/holdings/${stockCode}/history`);
    return Array.isArray(data) ? data : [];
}

export async function deleteTradeHistory(id) {
    await safeFetch(`api/holdings/history/${id}`, {
        method: 'DELETE'
    });
}

export async function updateTradeHistory(id, tradeData) {
    // tradeData: { quantity, price, tradeDate }
    return await safeFetch(`api/holdings/history/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tradeData),
    });
}

export async function addTrade(tradeData) {
    // tradeData: { stockCode, stockName, quantity, price, tradeDate }
    return await safeFetch('api/holdings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tradeData),
    });
}

// --- YouTube Intelligence Gallery (v16.1) ---
export async function fetchYoutubeGallery() {
    const data = await safeFetch('api/dashboard/youtube/gallery');
    return Array.isArray(data) ? data : [];
}

// --- Market Trend Rankings (v16.62: 증시 동향, v16.64: ETF/ETN 제외 필터) ---
export async function fetchMarketCapRankings(market = 'KOSPI', type = 'marketValue', page = 1, pageSize = 50, excludeEtf = true) {
    const data = await safeFetch(`api/dashboard/market-cap-rankings?market=${market}&type=${type}&page=${page}&pageSize=${pageSize}&excludeEtf=${excludeEtf}`);
    return data || { stocks: [], totalCount: 0 };
}

// --- Real Estate Market (v16.70: 부동산 현황 - KB / REB / 주간·월간·연간 / 실거래가) ---
export async function fetchRealEstateSummary(sourceType = 'KB', periodType = 'WEEKLY', baseDate = '') {
    const dateParam = baseDate ? `&baseDate=${encodeURIComponent(baseDate)}` : '';
    const data = await safeFetch(`api/dashboard/real-estate/summary?sourceType=${sourceType}&periodType=${periodType}${dateParam}`);
    return data || null;
}

export async function fetchRealEstateRankings(sourceType = 'KB', periodType = 'WEEKLY', baseDate = '', regionType = 'ALL', orderType = 'UP', limit = 50) {
    const dateParam = baseDate ? `&baseDate=${encodeURIComponent(baseDate)}` : '';
    const data = await safeFetch(`api/dashboard/real-estate/rankings?sourceType=${sourceType}&periodType=${periodType}${dateParam}&regionType=${encodeURIComponent(regionType)}&orderType=${orderType}&limit=${limit}`);
    return Array.isArray(data) ? data : [];
}

export async function fetchRealEstateDates(sourceType = 'KB', periodType = 'WEEKLY') {
    const data = await safeFetch(`api/dashboard/real-estate/dates?sourceType=${sourceType}&periodType=${periodType}`);
    return Array.isArray(data) ? data : [];
}

export async function fetchRealEstateTransactions(tradeType = 'ALL', limit = 150) {
    const data = await safeFetch(`api/dashboard/real-estate/transactions?tradeType=${encodeURIComponent(tradeType)}&limit=${limit}`);
    return Array.isArray(data) ? data : [];
}

export async function fetchRealEstateHistory(regionName = '서울', periodType = 'WEEKLY') {
    const data = await safeFetch(`api/dashboard/real-estate/history?regionName=${encodeURIComponent(regionName)}&periodType=${periodType}`);
    return Array.isArray(data) ? data : [];
}

export async function fetchRealEstateMomentum(sourceType = 'KB') {
    const data = await safeFetch(`api/dashboard/real-estate/momentum?sourceType=${sourceType}`);
    return Array.isArray(data) ? data : [];
}

