package com.stockPlus.controller;

import com.stockPlus.domain.StockChartDto;
import com.stockPlus.domain.StockPriceDto;
import com.stockPlus.domain.UserNote;
import com.stockPlus.domain.Watchlist;
import com.stockPlus.service.KisRealtimeService;
import com.stockPlus.service.KisStockService;
import com.stockPlus.service.StockDashboardService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Mono;

import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * 주식 대시보드 관련 기능을 통합하여 제공하는 컨트롤러입니다.
 * 관심종목(Watchlist), 주식 정보 및 차트, 사용자 메모, AI 시장 분석, 알림 등의 기능을 처리합니다.
 */
@RestController
@RequestMapping("/api/dashboard")
@RequiredArgsConstructor
@CrossOrigin(origins = {
    "https://stockplus.158.180.66.45.nip.io",
    "http://localhost:5173",
    "http://localhost:3000"
})
@lombok.extern.slf4j.Slf4j
public class StockDashboardController {

    private final StockDashboardService dashboardService;
    private final KisStockService kisStockService;
    private final KisRealtimeService kisRealtimeService;
    private final com.stockPlus.service.NaverService naverService;
    private final com.stockPlus.mapper.AdminMapper adminMapper;

    // --- Watchlist (관심 종목) ---

    /**
     * 관심 종목 목록을 조회합니다.
     * @param groupId 그룹 ID (선택 사항)
     * @return 관심 종목 리스트
     */
    @GetMapping("/watchlist")
    public List<Watchlist> getWatchlist(@RequestParam(required = false) Integer groupId) {
        log.info("Watchlist Fetch Request - Group: {}", groupId);
        return dashboardService.getWatchlist(groupId);
    }

    /**
     * [v44.7] 종목 마스터 상세 정보 조회 (소분류 업종명 확인용)
     */
    @GetMapping("/stocks/{stockCode}/master-detail")
    public Mono<Map<String, Object>> getStockMasterDetail(@PathVariable String stockCode) {
        log.info(">>> [Master-Detail Request] Code: {}", stockCode);
        return kisStockService.fetchStockMasterDetail(stockCode);
    }
    
    /**
     * 특정 종목의 거래원 수급 데이터를 조회합니다. (v13 Daum 데이터 활용)
     */
    @GetMapping("/stocks/{stockCode}/traders")
    public Mono<Map<String, Object>> getStockTraders(@PathVariable String stockCode) {
        return kisStockService.fetchTraders(stockCode)
                .map(live -> {
                    if (live != null && !live.isEmpty() && live.containsKey("top_brokers")) {
                        return live;
                    }
                    Map<String, Object> fallback = adminMapper.getLatestStockSupplyDemand(stockCode);
                    return fallback != null ? fallback : java.util.Collections.emptyMap();
                });
    }

    /**
     * 실시간 랭킹 Top 10을 조회합니다. (거래대금/상승률)
     */
    @GetMapping("/stocks/rankings/top")
    public List<Map<String, Object>> getTopRankings() {
        return adminMapper.getTopRankings();
    }

    /**
     * 즐겨찾기(Favorites)로 설정된 관심 종목만 조회합니다.
     * @return 즐겨찾기 종목 리스트
     */
    @GetMapping("/watchlist/favorites")
    public List<Watchlist> getFavorites() {
        return dashboardService.getFavorites();
    }

    /**
     * 관심 종목을 추가합니다.
     * @param watchlist 추가할 관심 종목 정보
     */
    @PostMapping("/watchlist")
    public void addToWatchlist(@RequestBody Watchlist watchlist) {
        log.info("Watchlist Add Request - Code: {}", watchlist.getStockCode());
        dashboardService.addToWatchlist(watchlist);
    }

    /**
     * 특정 종목을 관심 종목에서 삭제합니다.
     * @param stockCode 종목 코드
     * @param groupId 그룹 ID (기본값: 1)
     */
    @DeleteMapping("/watchlist/{stockCode}")
    public void removeFromWatchlist(@PathVariable String stockCode, @RequestParam(defaultValue = "1") int groupId) {
        dashboardService.removeFromWatchlist(stockCode, groupId);
    }

    /**
     * 특정 그룹의 모든 관심 종목을 삭제합니다.
     * @param groupId 그룹 ID
     */
    @DeleteMapping("/watchlist/group/{groupId}")
    public void removeAllFromWatchlist(@PathVariable int groupId) {
        dashboardService.removeAllFromWatchlist(groupId);
    }

    /**
     * 관심 종목의 즐겨찾기 상태를 토글(변경)합니다.
     * @param stockCode 종목 코드
     * @param payload 변경할 상태 값 (isFavorite: true/false)
     * @param groupId 그룹 ID
     */
    @PutMapping("/watchlist/{stockCode}/favorite")
    public void toggleFavorite(@PathVariable String stockCode, @RequestBody Map<String, Boolean> payload, @RequestParam(defaultValue = "1") int groupId) {
        boolean isFavorite = payload.get("isFavorite");
        dashboardService.toggleFavorite(stockCode, groupId, isFavorite);

        // [추가] 즐겨찾기 토글 시 실시간 구독/해제 즉시 반영
        com.stockPlus.domain.Watchlist item = new com.stockPlus.domain.Watchlist();
        item.setStockCode(stockCode);
        item.setExchangeCode("J"); // 기본 국내주식으로 요청 (내부에서 NX, UN 자동 처리)
        
        if (isFavorite) {
            kisRealtimeService.addSubscription(item);
        } else {
            kisRealtimeService.removeSubscription(item);
        }
    }

    /**
     * [디버그] KIS 웹소켓 세션이 고착되었을 때 강제로 토큰을 폐기하고 재연결합니다.
     * [보안] 관리자 전용 API
     */
    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping("/debug/refresh-approval")
    public ResponseEntity<String> forceRefreshApproval() {
        log.warn("Manual KIS session reset triggered via API.");
        kisRealtimeService.fullResetAndReconnect();
        return ResponseEntity.ok("Reset request submitted. Check backend logs.");
    }

    // --- User Keywords (사용자 키워드) ---
    
    @GetMapping("/keywords")
    public List<String> getUserKeywords() {
        try {
            return dashboardService.getUserKeywords();
        } catch (Exception e) {
            log.error("Error fetching keywords: {}", e.getMessage());
            return Collections.emptyList();
        }
    }

    @PostMapping("/keywords")
    public ResponseEntity<?> addUserKeyword(@RequestBody Map<String, String> payload) {
        try {
            dashboardService.addUserKeyword(payload.get("keyword"));
            return ResponseEntity.ok().build();
        } catch (Exception e) {
            log.error("Error adding keyword: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(e.getMessage());
        }
    }

    @DeleteMapping("/keywords")
    public ResponseEntity<?> deleteUserKeyword(@RequestParam String keyword) {
        try {
            dashboardService.deleteUserKeyword(keyword);
            return ResponseEntity.ok().build();
        } catch (Exception e) {
            log.error("Error deleting keyword: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(e.getMessage());
        }
    }

    // --- Stock Info & Chart (주식 정보 및 차트) ---

    /**
     * 주식 차트 데이터를 조회합니다. (한국투자증권 API 연동)
     * @param stockCode 종목 코드
     * @param exchangeCode 거래소 코드 (J: 국내, 등)
     * @param period 기간 (D: 일, W: 주, M: 월, etc. - API 스펙에 따름)
     * @return 차트 데이터 리스트 (비동기 Mono)
     */
    @GetMapping("/stocks/{stockCode}/chart")
    public Mono<List<StockChartDto>> getStockChart(
            @PathVariable String stockCode,
            @RequestParam(defaultValue = "J") String exchangeCode,
            @RequestParam(defaultValue = "1D") String period) {
        // [강력 디버깅] 로그 라이브러리를 우회하여 표준 출력으로 직접 찍음
        System.out.println(">>> [CRITICAL DEBUG] Chart Request Recieved !! Code: " + stockCode + ", Period: " + period);
        log.info(">>> [Chart Request] Code: {}, Exchange: {}, Period: {}", stockCode, exchangeCode, period);
        return kisStockService.fetchUnifiedChart(stockCode, exchangeCode, period);
    }

    /**
     * 주식 현재가를 조회합니다. (한국투자증권 API 연동)
     * @param stockCode 종목 코드
     * @param exchangeCode 거래소 코드
     * @return 현재가 정보 (비동기 Mono)
     */
    @GetMapping("/stocks/{stockCode}/price")
    public Mono<com.stockPlus.domain.StockPriceDto> getStockPrice(
            @PathVariable String stockCode,
            @RequestParam(defaultValue = "J") String exchangeCode) {
        return kisStockService.fetchUnifiedCurrentPrice(stockCode, exchangeCode);
    }

    /**
     * 특정 종목의 투자자 매매동향을 조회합니다.
     */
    @GetMapping("/stocks/{stockCode}/investors")
    public Mono<com.stockPlus.domain.InvestorDto> getStockInvestors(
            @PathVariable String stockCode,
            @RequestParam(defaultValue = "J") String exchangeCode) {
        return kisStockService.fetchInvestors(stockCode, exchangeCode);
    }

    // --- AI Market Insight (AI 시장 분석) ---

    /**
     * 최신 AI 시장 분석 리포트를 조회합니다.
     * @return 분석 리포트 내용
     */
    @GetMapping("/market-insight")
    public String getMarketInsight() {
        return dashboardService.getMarketInsight();
    }

    /**
     * AI 시장 분석 상세 리포트(차트·업종·심리·히스토리)를 조회합니다.
     */
    @GetMapping("/market-insight/detail")
    public Map<String, Object> getMarketInsightDetail() {
        return dashboardService.getMarketInsightDetail();
    }

    /**
     * 네이버 증권 오늘의 주요뉴스 목록을 조회합니다.
     */
    @GetMapping("/naver-main-news")
    public List<Map<String, Object>> getNaverMainNews(@RequestParam(defaultValue = "15") int limit) {
        return dashboardService.getNaverMainNews(limit);
    }

    /**
     * 네이버 부동산 오늘의 주요뉴스 목록을 조회합니다.
     */
    @GetMapping("/naver-realestate-news")
    public List<Map<String, Object>> getNaverRealEstateNews(@RequestParam(defaultValue = "8") int limit) {
        return dashboardService.getNaverRealEstateNews(limit);
    }

    /**
     * 증시 동향용 주요 거시 캘린더 & 핵심 공시 레이더를 조회합니다.
     */
    @GetMapping("/market-calendar-disclosures")
    public Map<String, Object> getMarketCalendarAndDisclosures() {
        return dashboardService.getMarketCalendarAndDisclosures();
    }

    /**
     * 종목별 공식 공시 목록을 조회합니다. (네이버 공식 공시 API 프록시, 5분 캐시)
     */
    @GetMapping("/stocks/{code}/disclosures")
    public List<Map<String, Object>> getStockDisclosures(
            @PathVariable String code,
            @RequestParam(defaultValue = "30") int pageSize) {
        return naverService.fetchStockDisclosures(code, pageSize);
    }

    /**
     * 국내 전체 ETF 레이더 목록 및 레버리지/인버스 심리 지표를 조회합니다. (KIS 쿼터 0회, 5분 캐시)
     */
    @GetMapping("/etf/list")
    public Map<String, Object> getEtfList() {
        return naverService.fetchEtfList();
    }

    /**
     * 네이버 증권 국내 ETF 공식 랭킹 TOP 100 (거래대금상위·인기종목·거래량상위·1/3/6개월 수익률)을 조회합니다.
     */
    @GetMapping("/etf/ranking")
    public Map<String, Object> getEtfRanking(@RequestParam(defaultValue = "priceTop") String type) {
        return naverService.fetchEtfRanking(type);
    }

    /**
     * 개별 ETF 상세 분석(설명·기초지수·총보수·분배율·자금유입·구성종목 TOP10·수급)을 조회합니다.
     */
    @GetMapping("/etf/{code}/detail")
    public Map<String, Object> getEtfDetail(@PathVariable String code) {
        return naverService.fetchEtfDetail(code);
    }

    /**
     * AI 시장 분석 리포트를 즉시 수동 갱신합니다. (Gemini 3.5 Flash 호출)
     */
    @PostMapping("/market-insight/refresh")
    public String refreshMarketInsight() {
        dashboardService.updateGeneralInsightScheduled();
        return dashboardService.getMarketInsight();
    }

    /**
     * 특정 관심 키워드에 대한 AI 심층 분석 팝업 데이터를 생성/조회합니다.
     */
    @GetMapping("/keywords/analyze")
    public Map<String, Object> analyzeKeyword(
            @RequestParam String keyword,
            @RequestParam(defaultValue = "false") boolean refresh) {
        return dashboardService.analyzeKeyword(keyword, refresh);
    }

    /**
     * 특정 주제에 대한 AI 특별 리포트를 조회합니다.
     * @return 특별 리포트 내용
     */
    @GetMapping("/special-report")
    public String getSpecializedReport() {
        return dashboardService.getSpecializedReport();
    }

    /**
     * AI 맞춤 리포트(전담 AI 분석가)를 즉시 수동 갱신합니다.
     */
    @PostMapping("/special-report/refresh")
    public String refreshSpecializedReport() {
        return dashboardService.refreshSpecializedReport();
    }

    /**
     * 증시 동향 순위 목록을 조회합니다. (KOSPI / KOSDAQ / ALL 지원, 시가총액/상승/하락/신고가/신저가, ETF/ETN 제외 옵션)
     */
    @GetMapping("/market-cap-rankings")
    public Map<String, Object> getMarketCapRankings(
            @RequestParam(defaultValue = "KOSPI") String market,
            @RequestParam(defaultValue = "marketValue") String type,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "50") int pageSize,
            @RequestParam(defaultValue = "true") boolean excludeEtf) {
        // 최대 300위 제한 (page * pageSize <= 300)
        int validPage = Math.max(1, Math.min(6, page));
        int validPageSize = Math.max(10, Math.min(100, pageSize));
        return dashboardService.getMarketCapRankings(market, type, validPage, validPageSize, excludeEtf);
    }

    // --- Notifications (알림) ---

    /**
     * 최근 알림 목록을 조회합니다.
     * @return 알림 리스트
     */
    @GetMapping("/notifications")
    public List<Map<String, Object>> getNotifications() {
        return dashboardService.getRecentNotifications();
    }

    /**
     * 읽지 않은 알림의 개수를 조회합니다.
     * @return 읽지 않은 알림 개수
     */
    @GetMapping("/notifications/unread-count")
    public int getUnreadCount() {
        return dashboardService.getUnreadNotificationCount();
    }

    /**
     * 알림을 읽음 처리합니다.
     */
    @PostMapping("/notifications/read")
    public void markAsRead() {
        dashboardService.markNotificationsAsRead();
    }

    // --- YouTube Intelligence Gallery (v16.1) ---

    /**
     * 관심종목 통합 유튜브 갤러리 피드를 조회합니다.
     * 계정 구분 없이 3개월 이내의 모든 수집된 영상을 반환합니다.
     */
    @GetMapping("/youtube/gallery")
    public List<com.stockPlus.domain.YoutubeFeedDto> getYoutubeGallery() {
        log.info(">>> [Youtube Gallery Request]");
        return dashboardService.getYoutubeGallery();
    }

    // --- Real Estate Dashboard (v16.70 부동산 시장 현황) ---

    /**
     * 부동산 시장 매크로 요약 지표 (KB부동산 / 한국부동산원 - 주간/월간/연간)
     */
    @GetMapping("/real-estate/summary")
    public Map<String, Object> getRealEstateSummary(
            @RequestParam(defaultValue = "KB") String sourceType,
            @RequestParam(defaultValue = "WEEKLY") String periodType,
            @RequestParam(required = false) String baseDate) {
        return adminMapper.getRealEstateSummary(sourceType, periodType, baseDate);
    }

    /**
     * 부동산 주간/월간/연간 상승/하락률 랭킹 (Top 50)
     */
    @GetMapping("/real-estate/rankings")
    public List<Map<String, Object>> getRealEstateWeeklyRankings(
            @RequestParam(defaultValue = "KB") String sourceType,
            @RequestParam(defaultValue = "WEEKLY") String periodType,
            @RequestParam(required = false) String baseDate,
            @RequestParam(defaultValue = "ALL") String regionType,
            @RequestParam(defaultValue = "UP") String orderType,
            @RequestParam(defaultValue = "50") int limit) {
        return adminMapper.getRealEstateWeeklyRankings(sourceType, periodType, baseDate, regionType, orderType, limit);
    }

    /**
     * 부동산 기준일자 목록 (월간/연간 선택 드롭다운용)
     */
    @GetMapping("/real-estate/dates")
    public List<String> getRealEstateDates(
            @RequestParam(defaultValue = "KB") String sourceType,
            @RequestParam(defaultValue = "WEEKLY") String periodType) {
        return adminMapper.getRealEstateDates(sourceType, periodType);
    }

    /**
     * 아파트 실거래가 (신고가 / 하락거래)
     */
    @GetMapping("/real-estate/transactions")
    public List<Map<String, Object>> getRealEstateTransactions(
            @RequestParam(defaultValue = "ALL") String tradeType,
            @RequestParam(defaultValue = "50") int limit) {
        return adminMapper.getRealEstateTransactions(tradeType, limit);
    }

    /**
     * 특정 지역 20주 시계열 추이 (KB vs REB, 매매 vs 전세)
     */
    @GetMapping("/real-estate/history")
    public List<Map<String, Object>> getRealEstateRegionHistory(
            @RequestParam String regionName,
            @RequestParam(defaultValue = "WEEKLY") String periodType) {
        return adminMapper.getRealEstateRegionHistory(regionName, periodType);
    }

    /**
     * 전 지역 4주/20주 모멘텀 및 매매·전세 동시 집계
     */
    @GetMapping("/real-estate/momentum")
    public List<Map<String, Object>> getRealEstateMomentum(
            @RequestParam(defaultValue = "KB") String sourceType) {
        return adminMapper.getRealEstateMomentum(sourceType);
    }

    // --- Debug/Admin (관리자용) ---

    /**
     * 수동으로 AI 특별 리포트 생성을 트리거합니다.
     * [보안] 관리자 전용 API
     */
    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping("/debug/trigger-special-report")
    public void triggerSpecialReport() {
        log.info("[Debug] Manually triggering Special AI Report...");
        dashboardService.updateSpecializedAnalysisScheduled();
    }
}
