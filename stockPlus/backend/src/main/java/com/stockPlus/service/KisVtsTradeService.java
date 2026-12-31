package com.stockPlus.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stockPlus.domain.StockChartDto;
import com.stockPlus.domain.StockPriceDto;
import com.stockPlus.mapper.AiPaperTradingMapper;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

@Slf4j
@Service
@RequiredArgsConstructor
public class KisVtsTradeService {

    private static final long MAX_TOTAL_EXPOSURE_WON = 80_000_000L; // 1억 중 최대 매수 한도 8,000만원 (예비현금 2,000만원)
    private static final int MAX_HOLDINGS_COUNT = 7;               // 최대 보유 종목 수 상한 (6~7종목 압축 운용)
    private static final int MAX_LONG_COUNT = 1;                   // 장기(LONG) 최대 1종목 상한
    private static final int MAX_MID_COUNT = 1;                    // 중기(MID) 최대 1종목 상한
    private static final int MAX_SWING_COUNT = 3;                  // 스윙(SWING) 최대 3종목 상한 (초과 시 SCALP 배정 → 단타 최소 2슬롯 확보)
    private static final long MIN_ORDER_BUDGET_WON = 1_000_000L;   // 최소 주문 금액 100만원 (자투리 매수 방지)
    private static final double AUTO_STOP_LOSS_PCT = -3.0;         // 공통 자동 손절선 (-3.0%)
    private static final double MARKET_CRASH_LIMIT_PCT = -2.0;     // 코스피/코스닥 -2.0% 이하 하락장 신규 매수 중단
    private static final double MARKET_RECOVERY_PCT = -1.3;        // 하락장 락 해제 기준 (-1.3% 이상 회복)
    private static final int RECOVERY_CONFIRM_STREAK = 3;          // 허수 반등 방어: 연속 3회(약 9분) 유지 시 해제
    private static final String KIS_LOG_USR_ID = "KIS_VTS";        // KIS 모의투자 AI 판단 일지 DB 식별자
    private static final String KIS_STYLE_USR_ID = "KIS_STYLE";    // KIS 보유종목별 AI 전략 DB 영구 저장 키

    private final AiPaperTradingMapper paperMapper;
    private final NaverService naverService;
    private final GeminiService geminiService;
    private final KisStockService kisStockService;
    private final JdbcTemplate jdbcTemplate;
    private final RestTemplate restTemplate = new RestTemplate();
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final Map<String, String> stockStyles = new ConcurrentHashMap<>(); // 종목별: SCALP | SWING | MID | LONG
    private final Map<String, Double> peakReturnRates = new ConcurrentHashMap<>(); // 종목별 보유 중 최고 수익률(트레일링 스탑용)
    private volatile boolean stylesLoaded = false;
    private volatile String lastAutoAction = "";
    private final Object vtsThrottleLock = new Object();
    private long lastVtsCallAtMs = 0L;
    private volatile Map<String, Object> cachedDashboard = null;
    private volatile Map<String, Object> lastGoodDashboard = null;
    private volatile long dashboardCachedAtMs = 0L;
    private static final long DASHBOARD_CACHE_TTL_MS = 15_000L;
    private static final long AFTER_HOURS_CACHE_TTL_MS = 600_000L; // 장 마감 후 10분 캐시
    private final java.util.concurrent.atomic.AtomicBoolean bgRefreshInFlight = new java.util.concurrent.atomic.AtomicBoolean(false);
    private static final int DAILY_STOP_LOSS_MAX = 2; // 당일 손절 2회 이상 시 당일 신규 매수 중단
    private volatile LocalDate stopLossCountDate = LocalDate.now(ZoneId.of("Asia/Seoul"));
    private final Set<String> dailyStopLossOrderNos = new HashSet<>();
    private volatile LocalDate pendingBuyDate = LocalDate.now(ZoneId.of("Asia/Seoul"));
    private final Map<String, Double> pendingBuyEstPrices = new ConcurrentHashMap<>();
    private volatile LocalDate crashLockDate = LocalDate.now(ZoneId.of("Asia/Seoul"));
    private volatile boolean crashLockActive = false;
    private int crashRecoveryStreak = 0;

    private synchronized void recordDailyStopLoss(String orderNo) {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        if (!today.equals(stopLossCountDate)) {
            stopLossCountDate = today;
            dailyStopLossOrderNos.clear();
        }
        if (orderNo != null && !orderNo.isBlank()) {
            dailyStopLossOrderNos.add(orderNo.trim());
        }
    }

    private synchronized int getTodayStopLossCount() {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        if (!today.equals(stopLossCountDate)) {
            stopLossCountDate = today;
            dailyStopLossOrderNos.clear();
        }
        return dailyStopLossOrderNos.size();
    }

    private Map<String, Object> fetchTodayOpenBuyReservations(String cano, String acntPrdtCd) {
        LocalDate todayKst = LocalDate.now(ZoneId.of("Asia/Seoul"));
        if (!todayKst.equals(pendingBuyDate)) {
            pendingBuyDate = todayKst;
            pendingBuyEstPrices.clear();
        }
        Set<String> openCodes = new HashSet<>();
        long reservedWon = 0L;
        boolean ok = false;
        if (!isConfigured() || cano == null || cano.isBlank()) {
            return Map.of("ok", false, "openCodes", openCodes, "reservedWon", reservedWon);
        }
        try {
            String today = todayKst.format(DateTimeFormatter.BASIC_ISO_DATE);
            String ordUrl = UriComponentsBuilder.fromHttpUrl(baseUrl + "/uapi/domestic-stock/v1/trading/inquire-daily-ccld")
                    .queryParam("CANO", cano)
                    .queryParam("ACNT_PRDT_CD", acntPrdtCd)
                    .queryParam("INQR_STRT_DT", today)
                    .queryParam("INQR_END_DT", today)
                    .queryParam("SLL_BUY_DVSN_CD", "02")
                    .queryParam("INQR_DVSN", "00")
                    .queryParam("PDNO", "")
                    .queryParam("CCLD_DVSN", "02")
                    .queryParam("ORD_GNO_BRNO", "")
                    .queryParam("ODNO", "")
                    .queryParam("INQR_DVSN_3", "00")
                    .queryParam("INQR_DVSN_1", "")
                    .queryParam("CTX_AREA_FK100", "")
                    .queryParam("CTX_AREA_NK100", "")
                    .toUriString();
            ResponseEntity<String> ordRes = callVtsWithRetry(
                    ordUrl, HttpMethod.GET, new HttpEntity<>(createAuthHeaders("VTTC8001R")));
            JsonNode ordRoot = objectMapper.readTree(ordRes.getBody());
            if (!"0".equals(ordRoot.path("rt_cd").asText(""))) {
                log.warn(">>> [KIS VTS] Open buy reservation non-zero rt_cd={} msg_cd={} msg1={}",
                        ordRoot.path("rt_cd").asText(""), ordRoot.path("msg_cd").asText(""), ordRoot.path("msg1").asText(""));
                return Map.of("ok", false, "openCodes", openCodes, "reservedWon", reservedWon);
            }
            JsonNode ordArr = ordRoot.path("output1");
            if (ordArr.isArray()) {
                for (JsonNode o : ordArr) {
                    if ("Y".equalsIgnoreCase(o.path("cncl_yn").asText(""))) continue;
                    int rmnQty = (int) parseDouble(o.path("rmn_qty").asText("0"));
                    if (rmnQty <= 0) {
                        int ordQty = (int) parseDouble(o.path("ord_qty").asText("0"));
                        int execQty = (int) parseDouble(o.path("tot_ccld_qty").asText("0"));
                        rmnQty = Math.max(0, ordQty - execQty);
                    }
                    if (rmnQty <= 0) continue;
                    String pdno = o.path("pdno").asText("").trim();
                    String odno = o.path("odno").asText("").trim();
                    if (!pdno.isEmpty()) openCodes.add(pdno);
                    double estUnitPrice = parseDouble(o.path("ord_unpr").asText("0"));
                    if (estUnitPrice <= 0) estUnitPrice = parseDouble(o.path("avg_prvs").asText("0"));
                    if (estUnitPrice <= 0 && !odno.isEmpty()) estUnitPrice = pendingBuyEstPrices.getOrDefault(odno, 0.0);
                    if (estUnitPrice <= 0) estUnitPrice = pendingBuyEstPrices.getOrDefault(pdno, 0.0);
                    if (estUnitPrice > 0) reservedWon += Math.round(estUnitPrice * rmnQty);
                }
            }
            ok = true;
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Open buy reservation fetch warning: {}", e.getMessage());
        }
        return Map.of("ok", ok, "openCodes", openCodes, "reservedWon", reservedWon);
    }

    @Value("${kis.vts.base-url:https://openapivts.koreainvestment.com:29443}")
    private String baseUrl;

    @Value("${kis.vts.key:}")
    private String appKey;

    @Value("${kis.vts.secret:}")
    private String appSecret;

    @Value("${kis.vts.cano:}")
    private String cano;

    @Value("${kis.vts.acnt-prdt-cd:01}")
    private String acntPrdtCd;

    private String cachedToken;
    private LocalDateTime tokenExpiry;

    public boolean isConfigured() {
        return appKey != null && !appKey.isBlank()
                && appSecret != null && !appSecret.isBlank()
                && cano != null && !cano.isBlank();
    }

    public boolean isAutoTradeEnabled() {
        try {
            return "Y".equalsIgnoreCase(paperMapper.getKisAutoTradeYn());
        } catch (Exception e) {
            return false;
        }
    }

    public Map<String, Object> setAutoTradeEnabled(boolean enabled) {
        String yn = enabled ? "Y" : "N";
        paperMapper.updateKisAutoTradeYn(yn);
        log.info(">>> [KIS VTS] Auto-trade DB persisted: {}", yn);
        return getDashboard();
    }

    @PostConstruct
    public void ensureBuyHoldColumn() {
        try {
            Integer cnt = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'collector_config' AND COLUMN_NAME = 'kis_buy_hold_yn'",
                Integer.class
            );
            if (cnt != null && cnt == 0) {
                jdbcTemplate.execute("ALTER TABLE collector_config ADD COLUMN kis_buy_hold_yn CHAR(1) NOT NULL DEFAULT 'N'");
                log.info(">>> [KIS VTS] Added kis_buy_hold_yn column to collector_config");
            }
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] ensureBuyHoldColumn warning: {}", e.getMessage());
        }
    }

    public boolean isBuyHoldEnabled() {
        try {
            String yn = jdbcTemplate.queryForObject(
                "SELECT COALESCE(kis_buy_hold_yn, 'N') FROM collector_config WHERE id = 1",
                String.class
            );
            return "Y".equalsIgnoreCase(yn);
        } catch (Exception e) {
            return false;
        }
    }

    public Map<String, Object> setBuyHoldEnabled(boolean hold) {
        String yn = hold ? "Y" : "N";
        try {
            jdbcTemplate.update("UPDATE collector_config SET kis_buy_hold_yn = ? WHERE id = 1", yn);
            String msg = hold
                    ? "[수동관망 전환] 신규 매수 일시중단 (보유종목 손절·익절 감시는 계속 유지)"
                    : "[신규매수 재개] 사용자 수동 관망 해제 · AI 조건 충족 시 매수 재개";
            lastAutoAction = LocalDateTime.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm:ss")) + " · " + msg;
            try {
                paperMapper.insertLog(KIS_LOG_USR_ID, "사용자 수동 관망 제어", msg);
            } catch (Exception ignored) {}
            invalidateDashboardCache();
            log.info(">>> [KIS VTS] Manual buy-hold DB persisted: {}", yn);
        } catch (Exception e) {
            log.error(">>> [KIS VTS] Failed to update buy-hold: {}", e.getMessage());
        }
        return getDashboard();
    }

    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void runOneTimeStyleRebalance() {
        try {
            Integer cnt = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM ai_paper_holdings WHERE usr_id = ? AND stock_code = '__REBAL_V2__'",
                Integer.class, KIS_STYLE_USR_ID
            );
            if (cnt != null && cnt == 0) {
                Map<String, Object> res = rebalanceExistingStyles();
                paperMapper.upsertHolding(KIS_STYLE_USR_ID, "__REBAL_V2__", "DONE", 1, 0.0);
                log.info(">>> [KIS VTS] One-time style rebalance V2 completed: {}", res);
            }
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] One-time style rebalance skipped: {}", e.getMessage());
        }
    }

    public Map<String, Object> setStockStyle(String stockCode, String style) {
        String code = stockCode == null ? "" : stockCode.trim();
        String s = normalizeStyle(style);
        if (!code.isEmpty()) {
            stockStyles.put(code, s);
            saveStyleToDb(code, s);
            invalidateDashboardCache();
            log.info(">>> [KIS VTS] Stock {} style changed to: {}", code, s);
        }
        return getDashboard();
    }

    private void loadPersistedStylesIfNeeded() {
        if (stylesLoaded) return;
        synchronized (stockStyles) {
            if (stylesLoaded) return;
            try {
                List<Map<String, Object>> saved = paperMapper.findHoldings(KIS_STYLE_USR_ID);
                if (saved != null) {
                    for (Map<String, Object> row : saved) {
                        String c = String.valueOf(row.getOrDefault("stockCode", "")).trim();
                        String st = String.valueOf(row.getOrDefault("stockName", "")).trim();
                        if (!c.isEmpty() && !st.isEmpty()) {
                            stockStyles.put(c, normalizeStyle(st));
                        }
                    }
                }
            } catch (Exception e) {
                log.warn(">>> [KIS VTS] Load persisted styles warning: {}", e.getMessage());
            } finally {
                stylesLoaded = true;
            }
        }
    }

    private void saveStyleToDb(String code, String style) {
        try {
            paperMapper.upsertHolding(KIS_STYLE_USR_ID, code, normalizeStyle(style), 1, 0.0);
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Save style warning ({}): {}", code, e.getMessage());
        }
    }

    private String normalizeStyle(String style) {
        String s = style == null ? "SWING" : style.trim().toUpperCase();
        if (!"SCALP".equals(s) && !"SWING".equals(s) && !"MID".equals(s) && !"LONG".equals(s)) {
            return "SWING";
        }
        return s;
    }

    private String getStyleForStock(String stockCode) {
        loadPersistedStylesIfNeeded();
        String existing = stockStyles.get(stockCode);
        if (existing != null) return existing;

        String autoAssigned = "SWING";
        try {
            List<Map<String, Object>> leaders = paperMapper.findTopAiLeadersForKis();
            for (Map<String, Object> cand : leaders) {
                if (stockCode.equals(String.valueOf(cand.get("stockCode")))) {
                    autoAssigned = determineAiStyleForCandidate(cand);
                    break;
                }
            }
        } catch (Exception ignored) {}
        stockStyles.put(stockCode, autoAssigned);
        saveStyleToDb(stockCode, autoAssigned);
        return autoAssigned;
    }

    private String determineAiStyleForCandidate(Map<String, Object> cand) {
        double score = parseDouble(String.valueOf(cand.getOrDefault("totalScore", 0)));
        double pScore = parseDouble(String.valueOf(cand.getOrDefault("patchtstScore", 50)));
        double sScore = parseDouble(String.valueOf(cand.getOrDefault("smartMoneyScore", 0)));
        if (score >= 69.0 && pScore >= 63.0 && sScore >= 45.0) return "LONG";
        if (score >= 67.5 && pScore >= 61.0 && sScore >= 35.0) return "MID";
        if (score >= 65.0 && sScore >= 30.0) return "SWING";
        return "SCALP";
    }

    private String enforceStyleSlotQuota(String candidateStyle, int longCount, int midCount, int swingCount, double totalScore) {
        String s = normalizeStyle(candidateStyle);
        // [v55.5] 초희귀 대장주(총점 75점↑ + LONG 조건 충족) 예외: 기존 LONG이 있어도 1슬롯 추가 허용(최대 2슬롯)
        int allowedLong = (totalScore >= 75.0) ? (MAX_LONG_COUNT + 1) : MAX_LONG_COUNT;
        if ("LONG".equals(s) && longCount >= allowedLong) {
            s = "MID";
        }
        if ("MID".equals(s) && midCount >= MAX_MID_COUNT) {
            s = "SWING";
        }
        if ("SWING".equals(s) && swingCount >= MAX_SWING_COUNT) {
            return "SCALP";
        }
        return s;
    }

    /**
     * 보유 중인 스윙/단타 종목의 AI 점수가 급등하고 상위 슬롯(MID/LONG)이 비어 있으면 자동 승격
     */
    private void promoteHoldingsIfEligible(Set<String> heldCodes, List<Map<String, Object>> leaders, List<String> actions) {
        if (heldCodes == null || heldCodes.isEmpty() || leaders == null || leaders.isEmpty()) return;
        int longCount = countHeldByStyle(heldCodes, "LONG");
        int midCount = countHeldByStyle(heldCodes, "MID");
        if (longCount >= (MAX_LONG_COUNT + 1) && midCount >= MAX_MID_COUNT) return;

        Map<String, Map<String, Object>> leaderByCode = new HashMap<>();
        for (Map<String, Object> cand : leaders) {
            leaderByCode.put(String.valueOf(cand.get("stockCode")), cand);
        }

        // 점수 높은 보유종목 순으로 승격 후보 탐색
        List<Map<String, Object>> heldCandidates = new ArrayList<>();
        for (String code : heldCodes) {
            Map<String, Object> cand = leaderByCode.get(code);
            if (cand != null) heldCandidates.add(cand);
        }
        heldCandidates.sort((a, b) -> Double.compare(
                parseDouble(String.valueOf(b.getOrDefault("totalScore", 0))),
                parseDouble(String.valueOf(a.getOrDefault("totalScore", 0)))
        ));

        for (Map<String, Object> cand : heldCandidates) {
            String code = String.valueOf(cand.get("stockCode"));
            String name = String.valueOf(cand.get("stockName"));
            String curStyle = getStyleForStock(code);
            String desired = determineAiStyleForCandidate(cand);
            double score = parseDouble(String.valueOf(cand.getOrDefault("totalScore", 0)));

            int allowedLong = (score >= 75.0) ? (MAX_LONG_COUNT + 1) : MAX_LONG_COUNT;
            if ("LONG".equals(desired) && !"LONG".equals(curStyle) && longCount < allowedLong) {
                boolean isException = longCount >= MAX_LONG_COUNT;
                stockStyles.put(code, "LONG");
                saveStyleToDb(code, "LONG");
                if ("MID".equals(curStyle)) midCount = Math.max(0, midCount - 1);
                longCount++;
                String msg = String.format("[AI전략승격] %s (%s → LONG | 종합 %.1f점%s)",
                        name, curStyle, score, isException ? " · 75+ 예외슬롯" : " 초강세");
                actions.add(msg);
                try { paperMapper.insertLog(KIS_LOG_USR_ID, "AI 전략 자동 승격", msg); } catch (Exception ignored) {}
            } else if (("MID".equals(desired) || "LONG".equals(desired))
                    && ("SCALP".equals(curStyle) || "SWING".equals(curStyle))
                    && midCount < MAX_MID_COUNT) {
                stockStyles.put(code, "MID");
                saveStyleToDb(code, "MID");
                midCount++;
                String msg = String.format("[AI전략승격] %s (%s → MID | 종합 %.1f점 상향)", name, curStyle, score);
                actions.add(msg);
                try { paperMapper.insertLog(KIS_LOG_USR_ID, "AI 전략 자동 승격", msg); } catch (Exception ignored) {}
            }
        }
    }

    private int countHeldByStyle(Set<String> heldCodes, String targetStyle) {
        int cnt = 0;
        for (String c : heldCodes) {
            if (targetStyle.equals(getStyleForStock(c))) cnt++;
        }
        return cnt;
    }

    /**
     * 현재 보유 종목의 전략을 LONG 1 / MID 1(RFHIC 우선 유지) + 나머지 SWING/SCALP로 재배치
     */
    public synchronized Map<String, Object> rebalanceExistingStyles() {
        loadPersistedStylesIfNeeded();
        Map<String, Object> dash = getDashboard(true);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> holdings = (List<Map<String, Object>>) dash.getOrDefault("holdings", List.of());

        int longCount = 0;
        int midCount = 0;
        int swingCount = 0;
        List<Map<String, Object>> updated = new ArrayList<>();

        // 1차: RFHIC(218410)는 MID 우선 고정, 기존 LONG 1개 우선 유지
        for (Map<String, Object> h : holdings) {
            String code = String.valueOf(h.getOrDefault("stockCode", ""));
            String name = String.valueOf(h.getOrDefault("stockName", code));
            String cur = getStyleForStock(code);
            if ("218410".equals(code)) {
                stockStyles.put(code, "MID");
                saveStyleToDb(code, "MID");
                midCount++;
                updated.add(Map.of("stockCode", code, "stockName", name, "from", cur, "to", "MID"));
            } else if ("LONG".equals(cur) && longCount < MAX_LONG_COUNT) {
                longCount++;
                updated.add(Map.of("stockCode", code, "stockName", name, "from", cur, "to", "LONG"));
            }
        }

        // 2차: 나머지 보유종목은 LONG 1 / MID 1 / SWING 3 / 초과 SCALP로 재배치
        for (Map<String, Object> h : holdings) {
            String code = String.valueOf(h.getOrDefault("stockCode", ""));
            String name = String.valueOf(h.getOrDefault("stockName", code));
            String cur = getStyleForStock(code);
            if ("218410".equals(code) || ("LONG".equals(cur) && updated.stream().anyMatch(u -> code.equals(u.get("stockCode"))))) {
                continue;
            }
            String next = cur;
            if ("LONG".equals(cur) || "MID".equals(cur)) {
                if (midCount < MAX_MID_COUNT) {
                    next = "MID";
                    midCount++;
                } else if (swingCount < MAX_SWING_COUNT) {
                    next = "SWING";
                    swingCount++;
                } else {
                    next = "SCALP";
                }
            } else if ("SWING".equals(cur)) {
                if (swingCount < MAX_SWING_COUNT) {
                    next = "SWING";
                    swingCount++;
                } else {
                    next = "SCALP";
                }
            }
            if (!next.equals(cur)) {
                stockStyles.put(code, next);
                saveStyleToDb(code, next);
            }
            updated.add(Map.of("stockCode", code, "stockName", name, "from", cur, "to", next));
        }

        cachedDashboard = null;
        return Map.of("status", "SUCCESS", "longCount", longCount, "midCount", midCount, "swingCount", swingCount, "holdings", updated);
    }

    private long getMaxPerOrderWon(String style) {
        return switch (normalizeStyle(style)) {
            case "SCALP" -> 13_000_000L;
            case "MID" -> 16_000_000L;
            case "LONG" -> 20_000_000L;
            default -> 13_000_000L;
        };
    }

    private double getTakeProfitPct(String style) {
        return switch (normalizeStyle(style)) {
            case "SCALP" -> 3.0;
            case "MID" -> 13.0;
            case "LONG" -> 66.0;
            default -> 6.0;
        };
    }

    /**
     * [v55.6] 전략별 손절선 분리 (SCALP/SWING -3.0% 유지, MID -5.0%, LONG -8.0%)
     */
    private double getStopLossPct(String style) {
        return switch (normalizeStyle(style)) {
            case "MID" -> -5.0;
            case "LONG" -> -8.0;
            default -> AUTO_STOP_LOSS_PCT; // SCALP, SWING: -3.0%
        };
    }

    private double getSellScoreThreshold(String style) {
        return switch (normalizeStyle(style)) {
            case "SCALP" -> 55.0;
            case "MID" -> 45.0;
            case "LONG" -> 40.0;
            default -> 50.0;
        };
    }

    private volatile String cachedHolidayDate = "";
    private volatile boolean cachedIsHoliday = false;
    private volatile long holidayCheckedAtMs = 0L;

    public boolean isTradingDay(LocalDate date) {
        DayOfWeek dow = date.getDayOfWeek();
        if (dow == DayOfWeek.SATURDAY || dow == DayOfWeek.SUNDAY) return false;
        String dateStr = date.toString();
        long nowMs = System.currentTimeMillis();
        if (dateStr.equals(cachedHolidayDate) && (nowMs - holidayCheckedAtMs) < 60_000L) {
            return !cachedIsHoliday;
        }
        boolean isHol = false;
        try {
            Integer cnt = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM market_holidays WHERE holiday_date = ?", Integer.class, dateStr);
            isHol = (cnt != null && cnt > 0);
        } catch (Exception ignored) {}
        cachedHolidayDate = dateStr;
        cachedIsHoliday = isHol;
        holidayCheckedAtMs = nowMs;
        return !isHol;
    }

    public boolean isMarketOpenNow() {
        LocalDateTime now = LocalDateTime.now(ZoneId.of("Asia/Seoul"));
        if (!isTradingDay(now.toLocalDate())) return false;
        LocalTime t = now.toLocalTime();
        return !t.isBefore(LocalTime.of(9, 0)) && !t.isAfter(LocalTime.of(15, 30));
    }

    public synchronized String getAccessToken() {
        if (!isConfigured()) {
            throw new IllegalStateException("KIS 모의투자 키/계좌(.env KIS_VTS_*)가 설정되지 않았습니다.");
        }
        if (cachedToken != null && tokenExpiry != null && LocalDateTime.now().isBefore(tokenExpiry)) {
            return cachedToken;
        }
        String url = baseUrl + "/oauth2/tokenP";
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);

        Map<String, String> body = new HashMap<>();
        body.put("grant_type", "client_credentials");
        body.put("appkey", appKey);
        body.put("appsecret", appSecret);

        ResponseEntity<String> res = restTemplate.postForEntity(url, new HttpEntity<>(body, headers), String.class);
        try {
            JsonNode root = objectMapper.readTree(res.getBody());
            String token = root.path("access_token").asText("");
            if (token.isEmpty()) {
                throw new RuntimeException("KIS VTS 토큰 발급 실패: " + res.getBody());
            }
            cachedToken = token;
            tokenExpiry = LocalDateTime.now().plusHours(23);
            log.info(">>> [KIS VTS] Access token refreshed for account {}-{}", cano, acntPrdtCd);
            return cachedToken;
        } catch (Exception e) {
            throw new RuntimeException("KIS VTS 토큰 파싱 실패: " + e.getMessage(), e);
        }
    }

    private HttpHeaders createAuthHeaders(String trId) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("authorization", "Bearer " + getAccessToken());
        headers.set("appkey", appKey);
        headers.set("appsecret", appSecret);
        headers.set("tr_id", trId);
        headers.set("custtype", "P");
        return headers;
    }

    private void sleepQuietly(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private void invalidateDashboardCache() {
        cachedDashboard = null;
        dashboardCachedAtMs = 0L;
    }

    private void throttleVtsCall() {
        synchronized (vtsThrottleLock) {
            long now = System.currentTimeMillis();
            long wait = 350L - (now - lastVtsCallAtMs);
            if (wait > 0) {
                sleepQuietly(wait);
            }
            lastVtsCallAtMs = System.currentTimeMillis();
        }
    }

    private ResponseEntity<String> callVtsWithRetry(String url, HttpMethod method, HttpEntity<?> entity) {
        for (int attempt = 0; attempt < 3; attempt++) {
            throttleVtsCall();
            try {
                return restTemplate.exchange(url, method, entity, String.class);
            } catch (Exception e) {
                String msg = e.getMessage() != null ? e.getMessage() : "";
                if (attempt < 2 && (msg.contains("EGW00201") || msg.contains("EGW00215"))) {
                    log.warn(">>> [KIS VTS] TPS limit hit (attempt {}), retrying after 900ms...", attempt + 1);
                    sleepQuietly(900L);
                    continue;
                }
                throw e;
            }
        }
        throw new RuntimeException("KIS VTS retry exhausted");
    }

    public Map<String, Object> getDashboard() {
        long now = System.currentTimeMillis();
        long ttl = isMarketOpenNow() ? DASHBOARD_CACHE_TTL_MS : AFTER_HOURS_CACHE_TTL_MS;
        if (cachedDashboard != null && (now - dashboardCachedAtMs) < ttl) {
            return withLiveFlags(cachedDashboard);
        }
        // Stale-While-Revalidate: 직전 스냅샷이 있으면 0.01초 만에 즉시 반환하고 백그라운드에서 최신 KIS 잔고 갱신
        if (lastGoodDashboard != null) {
            triggerBackgroundDashboardRefresh();
            return withLiveFlags(lastGoodDashboard);
        }
        return getDashboard(true);
    }

    private Map<String, Object> withLiveFlags(Map<String, Object> snap) {
        Map<String, Object> copy = new HashMap<>(snap);
        copy.put("autoTradeEnabled", isAutoTradeEnabled());
        copy.put("autoTradeYn", isAutoTradeEnabled() ? "Y" : "N");
        copy.put("buyHoldEnabled", isBuyHoldEnabled());
        copy.put("buyHoldYn", isBuyHoldEnabled() ? "Y" : "N");
        copy.put("marketOpen", isMarketOpenNow());
        copy.put("lastAutoAction", lastAutoAction);
        return copy;
    }

    private void triggerBackgroundDashboardRefresh() {
        if (bgRefreshInFlight.compareAndSet(false, true)) {
            java.util.concurrent.CompletableFuture.runAsync(() -> {
                try {
                    getDashboard(true);
                } catch (Exception e) {
                    log.debug(">>> [KIS VTS] Background dashboard refresh warning: {}", e.getMessage());
                } finally {
                    bgRefreshInFlight.set(false);
                }
            });
        }
    }

    public Map<String, Object> getDashboard(boolean includeOrders) {
        long now = System.currentTimeMillis();
        long ttl = isMarketOpenNow() ? DASHBOARD_CACHE_TTL_MS : AFTER_HOURS_CACHE_TTL_MS;
        if (includeOrders && cachedDashboard != null && (now - dashboardCachedAtMs) < ttl) {
            return withLiveFlags(cachedDashboard);
        }
        Map<String, Object> result = new HashMap<>();
        result.put("configured", isConfigured());
        result.put("accountNo", isConfigured() ? (cano + "-" + acntPrdtCd) : "");
        result.put("autoTradeEnabled", isAutoTradeEnabled());
        result.put("autoTradeYn", isAutoTradeEnabled() ? "Y" : "N");
        result.put("buyHoldEnabled", isBuyHoldEnabled());
        result.put("buyHoldYn", isBuyHoldEnabled() ? "Y" : "N");
        result.put("stopLossPct", AUTO_STOP_LOSS_PCT);
        result.put("maxExposureLimit", MAX_TOTAL_EXPOSURE_WON);
        result.put("marketOpen", isMarketOpenNow());
        result.put("lastAutoAction", lastAutoAction);
        if (!isConfigured()) {
            result.put("error", "KIS 모의투자 계좌 설정(.env KIS_VTS_*)이 없습니다.");
            return result;
        }

        try {
            // 1. 잔고 조회 (VTTC8434R)
            String balUrl = UriComponentsBuilder.fromHttpUrl(baseUrl + "/uapi/domestic-stock/v1/trading/inquire-balance")
                    .queryParam("CANO", cano)
                    .queryParam("ACNT_PRDT_CD", acntPrdtCd)
                    .queryParam("AFHR_FLPR_YN", "N")
                    .queryParam("OFL_YN", "")
                    .queryParam("INQR_DVSN", "02")
                    .queryParam("UNPR_DVSN", "01")
                    .queryParam("FUND_STTL_ICLD_YN", "N")
                    .queryParam("FNCG_AMT_AUTO_RDPT_YN", "N")
                    .queryParam("PRCS_DVSN", "01")
                    .queryParam("CTX_AREA_FK100", "")
                    .queryParam("CTX_AREA_NK100", "")
                    .toUriString();

            ResponseEntity<String> balRes = callVtsWithRetry(
                    balUrl, HttpMethod.GET, new HttpEntity<>(createAuthHeaders("VTTC8434R")));
            JsonNode balRoot = objectMapper.readTree(balRes.getBody());

            Map<String, Object> summary = new HashMap<>();
            JsonNode output2 = balRoot.path("output2");
            if (output2.isArray() && output2.size() > 0) {
                JsonNode s = output2.get(0);
                summary.put("cashBalance", parseDouble(s.path("dnca_tot_amt").asText("0")));
                summary.put("orderableCash", parseDouble(s.path("nxdy_excc_amt").asText("0")));
                summary.put("d2CashBalance", parseDouble(s.path("prvs_rcdl_excc_amt").asText("0")));
                summary.put("stockEvalTotal", parseDouble(s.path("scts_evlu_amt").asText("0")));
                summary.put("totalAssets", parseDouble(s.path("tot_evlu_amt").asText("0")));
                summary.put("purchaseTotal", parseDouble(s.path("pchs_amt_smtl_amt").asText("0")));
                summary.put("evalPnl", parseDouble(s.path("evlu_pfls_smtl_amt").asText("0")));
                summary.put("dailyPnl", parseDouble(s.path("asst_icdc_amt").asText("0")));
                summary.put("dailyReturnRate", parseDouble(s.path("asst_icdc_erng_rt").asText("0")));
            }
            result.put("summary", summary);

            List<Map<String, Object>> holdings = new ArrayList<>();
            JsonNode output1 = balRoot.path("output1");
            if (output1.isArray()) {
                for (JsonNode item : output1) {
                    int qty = (int) parseDouble(item.path("hldg_qty").asText("0"));
                    if (qty <= 0) continue;
                    Map<String, Object> h = new HashMap<>();
                    String code = item.path("pdno").asText("");
                    String style = getStyleForStock(code);
                    h.put("stockCode", code);
                    h.put("stockName", item.path("prdt_name").asText(""));
                    h.put("tradeStyle", style);
                    h.put("takeProfitPct", getTakeProfitPct(style));
                    h.put("stopLossPct", getStopLossPct(style));
                    h.put("quantity", qty);
                    h.put("orderableQty", (int) parseDouble(item.path("ord_psbl_qty").asText("0")));
                    h.put("avgPrice", parseDouble(item.path("pchs_avg_pric").asText("0")));
                    h.put("currentPrice", parseDouble(item.path("prpr").asText("0")));
                    h.put("evalAmount", parseDouble(item.path("evlu_amt").asText("0")));
                    h.put("pnl", parseDouble(item.path("evlu_pfls_amt").asText("0")));
                    h.put("returnRate", parseDouble(item.path("evlu_pfls_rt").asText("0")));
                    holdings.add(h);
                }
            }
            result.put("holdings", holdings);
            String rtCd = balRoot.path("rt_cd").asText("");
            String msg1 = balRoot.path("msg1").asText("").trim();
            result.put("rtCd", rtCd);
            result.put("message", msg1);

            if (!"0".equals(rtCd) && lastGoodDashboard != null) {
                Map<String, Object> fallback = new HashMap<>(lastGoodDashboard);
                fallback.put("autoTradeEnabled", isAutoTradeEnabled());
                fallback.put("autoTradeYn", isAutoTradeEnabled() ? "Y" : "N");
                fallback.put("buyHoldEnabled", isBuyHoldEnabled());
                fallback.put("buyHoldYn", isBuyHoldEnabled() ? "Y" : "N");
                fallback.put("marketOpen", isMarketOpenNow());
                fallback.put("lastAutoAction", lastAutoAction);
                fallback.put("balanceStale", true);
                fallback.put("rtCd", rtCd);
                fallback.put("message", "한투 원장 정산/일시 지연(" + msg1 + ") · 직전 정상 데이터 표시(자동주문 차단)");
                try {
                    fallback.put("aiLogs", paperMapper.findRecentLogs(KIS_LOG_USR_ID, 25));
                    fallback.put("aiTrades", paperMapper.findRecentTrades(KIS_LOG_USR_ID, 25));
                } catch (Exception ignored) {}
                return fallback;
            }

            // 2. 당일 주문/체결 내역 조회 (VTTC8001R)
            List<Map<String, Object>> orders = new ArrayList<>();
            if (includeOrders) {
                sleepQuietly(350);
                String today = LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.BASIC_ISO_DATE);
                String ordUrl = UriComponentsBuilder.fromHttpUrl(baseUrl + "/uapi/domestic-stock/v1/trading/inquire-daily-ccld")
                        .queryParam("CANO", cano)
                        .queryParam("ACNT_PRDT_CD", acntPrdtCd)
                        .queryParam("INQR_STRT_DT", today)
                        .queryParam("INQR_END_DT", today)
                        .queryParam("SLL_BUY_DVSN_CD", "00")
                        .queryParam("INQR_DVSN", "00")
                        .queryParam("PDNO", "")
                        .queryParam("CCLD_DVSN", "00")
                        .queryParam("ORD_GNO_BRNO", "")
                        .queryParam("ODNO", "")
                        .queryParam("INQR_DVSN_3", "00")
                        .queryParam("INQR_DVSN_1", "")
                        .queryParam("CTX_AREA_FK100", "")
                        .queryParam("CTX_AREA_NK100", "")
                        .toUriString();

                try {
                    ResponseEntity<String> ordRes = callVtsWithRetry(
                            ordUrl, HttpMethod.GET, new HttpEntity<>(createAuthHeaders("VTTC8001R")));
                    JsonNode ordRoot = objectMapper.readTree(ordRes.getBody());
                    String ordRtCd = ordRoot.path("rt_cd").asText("");
                    JsonNode ordArr = ordRoot.path("output1");
                    if (!"0".equals(ordRtCd)) {
                        log.warn(">>> [KIS VTS] VTTC8001R non-zero rt_cd={} msg_cd={} msg1={}",
                                ordRtCd, ordRoot.path("msg_cd").asText(""), ordRoot.path("msg1").asText(""));
                    } else if (!ordArr.isArray() || ordArr.isEmpty()) {
                        log.info(">>> [KIS VTS] VTTC8001R returned 0 orders (msg_cd={} msg1={})",
                                ordRoot.path("msg_cd").asText(""), ordRoot.path("msg1").asText(""));
                    }
                    if (ordArr.isArray()) {
                        for (JsonNode o : ordArr) {
                            Map<String, Object> row = new HashMap<>();
                            row.put("orderNo", o.path("odno").asText(""));
                            row.put("orderTime", o.path("ord_tmd").asText(""));
                            row.put("stockCode", o.path("pdno").asText(""));
                            row.put("stockName", o.path("prdt_name").asText(""));
                            row.put("side", "02".equals(o.path("sll_buy_dvsn_cd").asText("")) ? "BUY" : "SELL");
                            row.put("sideName", o.path("sll_buy_dvsn_cd_name").asText(""));
                            row.put("ordQty", (int) parseDouble(o.path("ord_qty").asText("0")));
                            row.put("execQty", (int) parseDouble(o.path("tot_ccld_qty").asText("0")));
                            row.put("ordPrice", parseDouble(o.path("ord_unpr").asText("0")));
                            row.put("execPrice", parseDouble(o.path("avg_prvs").asText("0")));
                            row.put("ordDvsnName", o.path("ord_dvsn_name").asText(""));
                            orders.add(row);
                        }
                    }
                } catch (Exception ex) {
                    log.warn(">>> [KIS VTS] Order history fetch warning: {}", ex.getMessage());
                }
            }
            result.put("orders", orders);
            List<Map<String, Object>> aiTrades = Collections.emptyList();
            try {
                result.put("aiLogs", paperMapper.findRecentLogs(KIS_LOG_USR_ID, 25));
                aiTrades = paperMapper.findRecentTrades(KIS_LOG_USR_ID, 25);
                result.put("aiTrades", aiTrades);
            } catch (Exception ex) {
                log.warn(">>> [KIS VTS] AI logs fetch warning: {}", ex.getMessage());
                result.put("aiLogs", Collections.emptyList());
                result.put("aiTrades", Collections.emptyList());
            }
            // 장 마감 후(17시 이후) 한투 VTS 일마감으로 VTTC8001R이 0건을 반환할 경우, 당일 DB 체결 기록으로 보완
            if (includeOrders && orders.isEmpty() && aiTrades != null && !aiTrades.isEmpty()) {
                String todayPrefix = LocalDate.now(ZoneId.of("Asia/Seoul")).toString(); // YYYY-MM-DD
                for (Map<String, Object> t : aiTrades) {
                    String tradedAt = t.get("tradedAt") != null ? String.valueOf(t.get("tradedAt")) : "";
                    if (!tradedAt.startsWith(todayPrefix)) continue;
                    String hhmm = tradedAt.length() >= 16 ? tradedAt.substring(11, 16).replace(":", "") + "00" : "";
                    String side = String.valueOf(t.getOrDefault("side", "BUY"));
                    int qty = t.get("quantity") != null ? ((Number) t.get("quantity")).intValue() : 0;
                    double px = t.get("price") != null ? ((Number) t.get("price")).doubleValue() : 0.0;
                    Map<String, Object> row = new HashMap<>();
                    row.put("orderNo", "DB-" + t.get("id"));
                    row.put("orderTime", hhmm);
                    row.put("stockCode", t.getOrDefault("stockCode", ""));
                    row.put("stockName", t.getOrDefault("stockName", ""));
                    row.put("side", side);
                    row.put("sideName", "BUY".equals(side) ? "현금매수" : "현금매도");
                    row.put("ordQty", qty);
                    row.put("execQty", qty);
                    row.put("ordPrice", px);
                    row.put("execPrice", px);
                    row.put("ordDvsnName", "DB체결기록");
                    orders.add(row);
                }
            }
            if (includeOrders && "0".equals(rtCd)) {
                recordDailySnapshot(summary, holdings.size());
                Map<String, Object> snap = Collections.unmodifiableMap(new HashMap<>(result));
                cachedDashboard = snap;
                lastGoodDashboard = snap;
                dashboardCachedAtMs = System.currentTimeMillis();
            }
        } catch (Exception e) {
            log.error(">>> [KIS VTS] Dashboard error: {}", e.getMessage());
            result.put("error", "KIS 모의투자 조회 실패: " + e.getMessage());
        }
        return result;
    }

    public Map<String, Object> placeOrder(String stockCode, String side, int qty, long price, String ordDvsn) {
        return placeOrder(stockCode, side, qty, price, ordDvsn, false);
    }

    public Map<String, Object> placeOrder(String stockCode, String side, int qty, long price, String ordDvsn, boolean recordToDb) {
        Map<String, Object> resMap = new HashMap<>();
        if (!isConfigured()) {
            resMap.put("success", false);
            resMap.put("message", "KIS 모의투자 설정이 없습니다.");
            return resMap;
        }
        String cleanCode = stockCode == null ? "" : stockCode.trim();
        if (cleanCode.length() != 6 || qty <= 0) {
            resMap.put("success", false);
            resMap.put("message", "종목코드(6자리)와 주문수량(1주 이상)을 정확히 입력해 주세요.");
            return resMap;
        }

        boolean isBuy = "BUY".equalsIgnoreCase(side);
        String trId = isBuy ? "VTTC0012U" : "VTTC0011U";
        String dvsn = (ordDvsn == null || ordDvsn.isBlank()) ? "01" : ordDvsn.trim();
        String ordUnpr = "01".equals(dvsn) ? "0" : String.valueOf(Math.max(0, price));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("CANO", cano);
        body.put("ACNT_PRDT_CD", acntPrdtCd);
        body.put("PDNO", cleanCode);
        body.put("ORD_DVSN", dvsn);
        body.put("ORD_QTY", String.valueOf(qty));
        body.put("ORD_UNPR", ordUnpr);

        HttpHeaders headers = createAuthHeaders(trId);

        String url = baseUrl + "/uapi/domestic-stock/v1/trading/order-cash";
        try {
            String jsonBody = objectMapper.writeValueAsString(body);
            ResponseEntity<String> response = callVtsWithRetry(url, HttpMethod.POST, new HttpEntity<>(jsonBody, headers));
            invalidateDashboardCache();
            JsonNode root = objectMapper.readTree(response.getBody());
            String rtCd = root.path("rt_cd").asText("");
            String msg = root.path("msg1").asText("").trim();
            String odno = root.path("output").path("ODNO").asText("");

            resMap.put("success", "0".equals(rtCd));
            resMap.put("rtCd", rtCd);
            resMap.put("message", msg);
            resMap.put("orderNo", odno);
            log.info(">>> [KIS VTS ORDER] {} {} {}주 ({}) => rt_cd={}, odno={}, msg={}",
                    side, cleanCode, qty, dvsn, rtCd, odno, msg);
            if (recordToDb && "0".equals(rtCd)) {
                try {
                    String sName = cleanCode;
                    try {
                        String found = jdbcTemplate.queryForObject(
                                "SELECT stock_name FROM stock_master WHERE stock_code = ? LIMIT 1",
                                String.class, cleanCode);
                        if (found != null && !found.isBlank()) sName = found;
                    } catch (Exception ignored) {}
                    double refPx = price > 0 ? price : 0.0;
                    if (refPx <= 0) {
                        try {
                            StockPriceDto dto = kisStockService.fetchCurrentPrice(cleanCode).block();
                            if (dto != null && dto.getCurrentPrice() != null) {
                                refPx = parseDouble(dto.getCurrentPrice());
                            }
                        } catch (Exception ignored) {}
                    }
                    String ordDate = LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.BASIC_ISO_DATE);
                    // [v58.9 / v59.3] 주문 접수와 체결 분리: 미체결 접수 단계에서는 quantity=0, total_amount=0, realized_pnl=0 (보유수량/원가 오염 방지)
                    String reason = String.format("[수동주문/접수대기·체결확인중] %s 주문 %d주 (주문일:%s%s)",
                            isBuy ? "현금매수" : "현금매도",
                            qty,
                            ordDate,
                            odno.isEmpty() ? "" : (", #" + odno));
                    paperMapper.insertTrade(KIS_LOG_USR_ID, cleanCode, sName, isBuy ? "BUY" : "SELL",
                            0, refPx, 0L, 0L, 0L, reason);
                    paperMapper.insertLog(KIS_LOG_USR_ID,
                            String.format("사용자 수동 주문 접수 · %s (%s) %d주", sName, cleanCode, qty),
                            reason);
                } catch (Exception ex) {
                    log.warn(">>> [KIS VTS ORDER] DB trade record warning: {}", ex.getMessage());
                }
            }
        } catch (Exception e) {
            log.error(">>> [KIS VTS ORDER ERROR] {}", e.getMessage());
            resMap.put("success", false);
            resMap.put("message", "KIS 모의투자 주문 오류: " + e.getMessage());
        }
        return resMap;
    }

    /**
     * KIS 모의투자 AI 자율 매매 실행 (최대 매수 한도 2,000만원 / 종목당 500만원)
     */
    public synchronized Map<String, Object> runAutoTradeCycle(boolean forceManual) {
        if (!isConfigured()) {
            Map<String, Object> res = getDashboard();
            res.put("autoActionMessage", "KIS 모의투자 계좌가 설정되지 않았습니다.");
            return res;
        }
        if (!forceManual && !isAutoTradeEnabled()) {
            return getDashboard();
        }
        if (!isMarketOpenNow()) {
            Map<String, Object> res = getDashboard();
            res.put("blocked", true);
            res.put("autoActionMessage", "정규장 운영 시간(평일 09:00~15:30)에만 실행됩니다. (장후매매 미지원)");
            return res;
        }

        Map<String, Object> dash = getDashboard(false);
        if (dash.containsKey("error")
                || Boolean.TRUE.equals(dash.get("balanceStale"))
                || !"0".equals(String.valueOf(dash.getOrDefault("rtCd", "")))) {
            String msg = dash.containsKey("error")
                    ? String.valueOf(dash.get("error"))
                    : String.format("[잔고조회실패·자동주문보류] 최신 KIS 잔고 미확인 (rtCd=%s, %s)",
                        dash.getOrDefault("rtCd", ""), dash.getOrDefault("message", ""));
            lastAutoAction = LocalDateTime.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm:ss")) + " · " + msg;
            dash.put("blocked", true);
            dash.put("autoActionMessage", msg);
            return dash;
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> summary = (Map<String, Object>) dash.getOrDefault("summary", Collections.emptyMap());
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> holdings = (List<Map<String, Object>>) dash.getOrDefault("holdings", Collections.emptyList());

        long cashBalance = Math.round(parseDouble(String.valueOf(summary.getOrDefault("cashBalance", 0))));
        long purchaseTotal = Math.round(parseDouble(String.valueOf(summary.getOrDefault("purchaseTotal", 0))));

        List<Map<String, Object>> leaders = paperMapper.findTopAiLeadersForKis();
        Map<String, Double> leaderScores = new HashMap<>();
        for (Map<String, Object> l : leaders) {
            leaderScores.put(String.valueOf(l.get("stockCode")), parseDouble(String.valueOf(l.getOrDefault("totalScore", 0))));
        }

        List<String> actions = new ArrayList<>();
        Set<String> heldCodes = new HashSet<>();

        // 1. 보유 종목별 익절/손절/추세전환 매도 체크
        for (Map<String, Object> h : holdings) {
            String code = String.valueOf(h.get("stockCode"));
            String name = String.valueOf(h.get("stockName"));
            String style = getStyleForStock(code);
            double tpPct = getTakeProfitPct(style);
            double slPct = getStopLossPct(style);
            int ordQty = ((Number) h.getOrDefault("orderableQty", 0)).intValue();
            double ret = parseDouble(String.valueOf(h.getOrDefault("returnRate", 0)));
            double evalAmt = parseDouble(String.valueOf(h.getOrDefault("evalAmount", 0)));
            double avgPrice = parseDouble(String.valueOf(h.getOrDefault("avgPrice", 0)));
            heldCodes.add(code);

            if (ordQty <= 0) continue;

            double peakRet = peakReturnRates.merge(code, ret, Math::max);
            boolean stopLoss = ret <= slPct;
            boolean trailingStop = (peakRet >= 5.0) && ((peakRet - ret) >= 2.5) && (ret > 0.0);
            boolean limitUpTake = !"LONG".equals(style) && ret >= 25.0;
            boolean takeProfit = ret >= tpPct || limitUpTake || trailingStop;
            boolean scoreDrop = leaderScores.containsKey(code) && leaderScores.get(code) < getSellScoreThreshold(style);

            if (stopLoss || takeProfit || scoreDrop) {
                Map<String, Object> ordRes = placeOrder(code, "SELL", ordQty, 0L, "01");
                if (Boolean.TRUE.equals(ordRes.get("success"))) {
                    peakReturnRates.remove(code);
                    double estPrice = parseDouble(String.valueOf(h.getOrDefault("currentPrice", 0)));
                    String odno = String.valueOf(ordRes.getOrDefault("orderNo", ""));
                    Map<String, Object> exec = fetchExecutionByOrderNo(odno, code, ordQty, estPrice);
                    String fillStatus = String.valueOf(exec.getOrDefault("fillStatus", "PENDING"));
                    boolean confirmedFill = "FILLED".equals(fillStatus) || "PARTIAL".equals(fillStatus);
                    int recQty = confirmedFill ? ((Number) exec.get("execQty")).intValue() : 0;
                    if (stopLoss && confirmedFill && recQty > 0) recordDailyStopLoss(odno);
                    double recPrice = parseDouble(String.valueOf(exec.get("execPrice")));
                    long recAmt = confirmedFill ? Math.round(recPrice * recQty) : 0L;
                    long pnl = confirmedFill ? Math.round((recPrice - avgPrice) * recQty) : 0L;
                    String fillTag = String.valueOf(exec.getOrDefault("fillTag", "접수대기·체결확인중"));
                    String ordDate = LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.BASIC_ISO_DATE);
                    String tag = stopLoss ? String.format("손절(%.1f%%)", slPct)
                            : (trailingStop ? String.format("트레일링스탑(최고%+.1f%%→%+.1f%%)", peakRet, ret)
                            : (limitUpTake ? "상한가권익절(+25%↑)"
                            : (takeProfit ? String.format("익절(%+.1f%%)", tpPct) : "추세이탈")));
                    String actionStr = String.format("[%s/%s/%s] %s %d주 @%,.0f원 (수익률 %+.2f%%, 주문일:%s%s)",
                            style, tag, fillTag, name, confirmedFill ? recQty : ordQty, recPrice, ret, ordDate, odno.isEmpty() ? "" : ", #" + odno);
                    actions.add(actionStr);
                    try {
                        paperMapper.insertTrade(KIS_LOG_USR_ID, code, name, "SELL", recQty, recPrice, recAmt, 0L, pnl, actionStr);
                    } catch (Exception ignored) {}
                    recordTradeLineage("", code, name, "SELL", leaderScores.getOrDefault(code, 0.0), 0.0, 0.0,
                            estPrice, estPrice, confirmedFill ? recPrice : 0.0, ordQty, confirmedFill ? recQty : 0,
                            fillStatus, ordDate, odno, actionStr);
                    if (confirmedFill) {
                        purchaseTotal = Math.max(0L, purchaseTotal - Math.round(avgPrice * recQty));
                        cashBalance += recAmt;
                    }
                }
            }
        }

        // 2. 코스피/코스닥 -2.0% 이하 하락장 관망 + 허수 반등 방어(연속 3회 -1.3%↑ 유지 시 해제) + 시초가 회피 + 당일 손절 2회↑ 중단 체크
        Double kospiRateObj = fetchIndexChangeRate("0001");
        Double kosdaqRateObj = fetchIndexChangeRate("1001");
        boolean indexFetchFailed = (kospiRateObj == null || kosdaqRateObj == null);
        double kospiRate = kospiRateObj != null ? kospiRateObj : 0.0;
        double kosdaqRate = kosdaqRateObj != null ? kosdaqRateObj : 0.0;
        LocalDate todayKst = LocalDate.now(ZoneId.of("Asia/Seoul"));
        boolean isCrashMarket;
        String crashStatusNote = "";
        synchronized (this) {
            if (!todayKst.equals(crashLockDate)) {
                crashLockDate = todayKst;
                crashLockActive = false;
                crashRecoveryStreak = 0;
            }
            if (kospiRate <= MARKET_CRASH_LIMIT_PCT || kosdaqRate <= MARKET_CRASH_LIMIT_PCT) {
                crashLockActive = true;
                crashRecoveryStreak = 0;
                crashStatusNote = String.format("기준 %.1f%%↓ 진입중단", MARKET_CRASH_LIMIT_PCT);
            } else if (crashLockActive) {
                if (kospiRate >= MARKET_RECOVERY_PCT && kosdaqRate >= MARKET_RECOVERY_PCT) {
                    crashRecoveryStreak++;
                    if (crashRecoveryStreak >= RECOVERY_CONFIRM_STREAK) {
                        crashLockActive = false;
                        crashRecoveryStreak = 0;
                    } else {
                        crashStatusNote = String.format("허수반등 검증중 (%d/%d회 · 기준 %.1f%%↑)",
                                crashRecoveryStreak, RECOVERY_CONFIRM_STREAK, MARKET_RECOVERY_PCT);
                    }
                } else {
                    crashRecoveryStreak = 0;
                    crashStatusNote = String.format("반등 미흡·관망유지 (해제기준 %.1f%%↑)", MARKET_RECOVERY_PCT);
                }
            }
            isCrashMarket = crashLockActive;
        }
        String marketToneDesc = String.format("코스피 %+.2f%% · 코스닥 %+.2f%%", kospiRate, kosdaqRate);
        LocalTime nowKst = LocalTime.now(ZoneId.of("Asia/Seoul"));
        boolean isOpeningVolatility = nowKst.isBefore(LocalTime.of(9, 10));
        // 장중 매수 판단 직전 당일 체결 동기화 (늦게 체결된 손절 주문 반영 — 실패 시 신규 매수 보류)
        boolean execSyncOk = syncTodayExecutedOrdersInternal();
        int todayStops = getTodayStopLossCount();
        boolean isDailyStopLimitReached = todayStops >= DAILY_STOP_LOSS_MAX;

        // 2-5. 보유 중인 스윙/단타 종목의 점수 급등 시 상위 슬롯(MID/LONG) 여석이 있으면 자동 승격
        promoteHoldingsIfEligible(heldCodes, leaders, actions);

        // 3. 최대 매수 한도(8,000만원) 내 AI 상위 종목 신규 매수 (실시간 캔들/이평/거래량 검증 + Gemini 악재 필터 + 미체결 매수 예약 반영)
        Map<String, Object> openBuyInfo = fetchTodayOpenBuyReservations(cano, acntPrdtCd);
        boolean openBuyFetchOk = Boolean.TRUE.equals(openBuyInfo.get("ok"));
        @SuppressWarnings("unchecked")
        Set<String> openBuyCodes = (Set<String>) openBuyInfo.get("openCodes");
        long openBuyReservedWon = ((Number) openBuyInfo.get("reservedWon")).longValue();
        heldCodes.addAll(openBuyCodes);
        long remainingLimit = Math.max(0L, MAX_TOTAL_EXPOSURE_WON - purchaseTotal - openBuyReservedWon);
        cashBalance = Math.max(0L, cashBalance - openBuyReservedWon);
        int buyCount = 0;
        int currentHoldingsCount = heldCodes.size();
        boolean isManualBuyHold = isBuyHoldEnabled();
        if (isManualBuyHold) {
            actions.add("[수동관망중·신규매수중단] 사용자 관망 설정 적용중 (보유종목 손절·익절 감시는 정상 유지)");
        } else if (indexFetchFailed) {
            actions.add("[지수조회실패·매수보류] 코스피/코스닥 등락률 조회 실패로 안전 관망 (보유종목 감시는 유지)");
        } else if (!execSyncOk) {
            actions.add("[체결동기화실패·매수보류] 당일 체결 동기화 실패로 지연 손절 누락 방지 관망 (보유종목 감시는 유지)");
        } else if (!openBuyFetchOk) {
            actions.add("[미체결조회실패·매수보류] 미체결 매수 주문 조회 실패로 중복 매수 방지 관망 (보유종목 감시는 유지)");
        } else if (isCrashMarket) {
            actions.add(String.format("[하락장관망·매수중단] %s (%s)", marketToneDesc, crashStatusNote));
        } else if (isOpeningVolatility) {
            actions.add(String.format("[시초가회피·관망] 09:10 이후 신규 매수 시작 (현재 %s)", nowKst.format(DateTimeFormatter.ofPattern("HH:mm"))));
        } else if (isDailyStopLimitReached) {
            actions.add(String.format("[일일손절상한·매수중단] 당일 손절 %d회 도달 → 금일 신규 매수 중단", todayStops));
        } else if (leaders.isEmpty()) {
            actions.add("[당일추천없음·매수보류] 당일(CURDATE) 생성된 AI 추천 회차가 없어 신규 매수 관망");
        } else if (currentHoldingsCount >= MAX_HOLDINGS_COUNT) {
            actions.add(String.format("[보유상한·관망] 현재 %d종목 보유중 (최대 %d종목 압축 운용)", currentHoldingsCount, MAX_HOLDINGS_COUNT));
        } else {
        for (Map<String, Object> cand : leaders) {
            if (currentHoldingsCount >= MAX_HOLDINGS_COUNT || remainingLimit < MIN_ORDER_BUDGET_WON || cashBalance < MIN_ORDER_BUDGET_WON || buyCount >= 2) break;
            String code = String.valueOf(cand.get("stockCode"));
            String name = String.valueOf(cand.get("stockName"));
            double score = parseDouble(String.valueOf(cand.getOrDefault("totalScore", 0)));
            double refPrice = parseDouble(String.valueOf(cand.getOrDefault("priceAtRecom", 0)));

            if (heldCodes.contains(code) || score < 65.0 || refPrice <= 0) continue;

            String candRunAt = String.valueOf(cand.getOrDefault("capturedAt", ""));
            double candSm = parseDouble(String.valueOf(cand.getOrDefault("smartMoneyScore", 0)));
            double candPt = parseDouble(String.valueOf(cand.getOrDefault("patchtstScore", 0)));
            // [v17.34] 실시간 캔들·이평선·거래량·윗꼬리 매매 기법 검증
            Map<String, Object> candleCheck = evaluateLiveCandleEntry(code, name, refPrice);
            if (Boolean.TRUE.equals(candleCheck.get("blocked"))) {
                String blkReason = String.valueOf(candleCheck.get("reason"));
                actions.add(String.format("[차트보류·관망] %s (%s)", name, blkReason));
                recordTradeLineage(candRunAt, code, name, "BLOCKED", score, candPt, candSm,
                        refPrice, 0.0, 0.0, 0, 0, "BLOCKED",
                        todayKst.format(DateTimeFormatter.BASIC_ISO_DATE), "", "차트보류: " + blkReason);
                continue;
            }
            double livePrice = parseDouble(String.valueOf(candleCheck.getOrDefault("livePrice", refPrice)));
            if (livePrice <= 0) livePrice = refPrice;
            String chartNote = String.valueOf(candleCheck.getOrDefault("reason", "실시간 차트 검증 통과"));

            String rawStyle = determineAiStyleForCandidate(cand);
            int curLongCount = countHeldByStyle(heldCodes, "LONG");
            int curMidCount = countHeldByStyle(heldCodes, "MID");
            int curSwingCount = countHeldByStyle(heldCodes, "SWING");
            String assignedStyle = enforceStyleSlotQuota(rawStyle, curLongCount, curMidCount, curSwingCount, score);
            long budget = Math.min(getMaxPerOrderWon(assignedStyle), Math.min(remainingLimit, cashBalance));
            int qty = (int) Math.floor(budget / livePrice);
            if (qty <= 0) continue;

            // [v17.33] 매수 직전 Gemini 돌발 악재 뉴스 리스크 필터링
            String newsCheckNote = "뉴스 검증 통과";
            try {
                List<String> headlines = naverService.searchNewsHeadlines(name);
                Map<String, Object> risk = geminiService.checkBuyNewsRisk(name, headlines);
                if (Boolean.TRUE.equals(risk.get("blocked"))) {
                    String riskReason = String.valueOf(risk.getOrDefault("reason", "돌발 악재 감지"));
                    actions.add(String.format("[Gemini악재차단·관망] %s (%s)", name, riskReason));
                    recordTradeLineage(candRunAt, code, name, "BLOCKED", score, candPt, candSm,
                            refPrice, livePrice, 0.0, qty, 0, "BLOCKED",
                            todayKst.format(DateTimeFormatter.BASIC_ISO_DATE), "", "Gemini악재차단: " + riskReason);
                    continue;
                }
                newsCheckNote = String.valueOf(risk.getOrDefault("reason", "특이 악재 없음"));
            } catch (Exception ignored) {}

            Map<String, Object> ordRes = placeOrder(code, "BUY", qty, 0L, "01");
            if (Boolean.TRUE.equals(ordRes.get("success"))) {
                stockStyles.put(code, assignedStyle);
                saveStyleToDb(code, assignedStyle);
                String odno = String.valueOf(ordRes.getOrDefault("orderNo", ""));
                if (!odno.isEmpty()) pendingBuyEstPrices.put(odno, livePrice);
                pendingBuyEstPrices.put(code, livePrice);
                Map<String, Object> exec = fetchExecutionByOrderNo(odno, code, qty, livePrice);
                String buyFillStatus = String.valueOf(exec.getOrDefault("fillStatus", "PENDING"));
                boolean buyConfirmed = "FILLED".equals(buyFillStatus) || "PARTIAL".equals(buyFillStatus);
                int recQty = buyConfirmed ? ((Number) exec.get("execQty")).intValue() : 0;
                double recPrice = parseDouble(String.valueOf(exec.get("execPrice")));
                long recAmt = buyConfirmed ? Math.round(recPrice * recQty) : 0L;
                long reserveAmt = Math.round(livePrice * qty);
                String fillTag = String.valueOf(exec.getOrDefault("fillTag", "접수대기·체결확인중"));
                String ordDate = LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.BASIC_ISO_DATE);
                remainingLimit = Math.max(0L, remainingLimit - (buyConfirmed ? recAmt : reserveAmt));
                cashBalance = Math.max(0L, cashBalance - (buyConfirmed ? recAmt : reserveAmt));
                heldCodes.add(code);
                currentHoldingsCount++;
                buyCount++;
                double ptScore = parseDouble(String.valueOf(cand.getOrDefault("patchtstScore", 0)));
                double smScore = parseDouble(String.valueOf(cand.getOrDefault("smartMoneyScore", 0)));
                String buyReason = String.format("[AI매수·%s/%s] %s %d주 @%,.0f원 (종합 %.1f점 · PatchTST %.1f · 스마트머니 %.1f | %s | Gemini: %s | 주문일:%s%s)",
                        assignedStyle, fillTag, name, buyConfirmed ? recQty : qty, recPrice, score, ptScore, smScore, chartNote, newsCheckNote,
                        ordDate, odno.isEmpty() ? "" : " | #" + odno);
                actions.add(buyReason);
                try {
                    paperMapper.insertTrade(KIS_LOG_USR_ID, code, name, "BUY", recQty, recPrice, recAmt, 0L, 0L, buyReason);
                } catch (Exception ignored) {}
                recordTradeLineage(candRunAt, code, name, "BUY", score, ptScore, smScore,
                        refPrice, livePrice, buyConfirmed ? recPrice : 0.0, qty, buyConfirmed ? recQty : 0,
                        buyFillStatus, ordDate, odno, buyReason);
            }
        }
        }

        String summaryMsg = actions.isEmpty()
                ? String.format("관망 유지 (%s · 조건 충족 매매 없음 · 매입금 %,d원 / 한도 %,d원)", marketToneDesc, purchaseTotal, MAX_TOTAL_EXPOSURE_WON)
                : String.join(" | ", actions);
        lastAutoAction = LocalDateTime.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm:ss")) + " · " + summaryMsg;

        try {
            List<String> topNames = new ArrayList<>();
            for (int i = 0; i < Math.min(3, leaders.size()); i++) {
                Map<String, Object> c = leaders.get(i);
                topNames.add(String.format("%s(%.1f점)", c.get("stockName"), parseDouble(String.valueOf(c.getOrDefault("totalScore", 0)))));
            }
            String marketSummary = String.format("[%s] 보유 %d종목 · 매입금 %,d원 / 한도 %,d원 · AI 상위후보: %s",
                    marketToneDesc, holdings.size(), purchaseTotal, MAX_TOTAL_EXPOSURE_WON,
                    topNames.isEmpty() ? "없음" : String.join(", ", topNames));
            paperMapper.insertLog(KIS_LOG_USR_ID, marketSummary, summaryMsg);
        } catch (Exception ignored) {}

        Map<String, Object> updated = getDashboard();
        updated.put("autoActionMessage", summaryMsg);
        return updated;
    }

    /**
     * 1분 실시간 KIS 보유종목별 손절(-3%) & 목표 익절(종목별 전략 + 상한가권 급등, LONG 제외) 감시
     */
    public void monitorKisStopLoss() {
        if (!isConfigured() || !isAutoTradeEnabled() || !isMarketOpenNow()) return;
        try {
            Map<String, Object> dash = getDashboard(false);
            if (dash.containsKey("error")
                    || Boolean.TRUE.equals(dash.get("balanceStale"))
                    || !"0".equals(String.valueOf(dash.getOrDefault("rtCd", "")))) {
                log.warn(">>> [KIS VTS] Realtime monitor skipped due to stale/failed balance (rtCd={})", dash.getOrDefault("rtCd", ""));
                return;
            }
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> holdings = (List<Map<String, Object>>) dash.getOrDefault("holdings", Collections.emptyList());
            for (Map<String, Object> h : holdings) {
                String code = String.valueOf(h.get("stockCode"));
                String name = String.valueOf(h.get("stockName"));
                String style = getStyleForStock(code);
                double tpPct = getTakeProfitPct(style);
                double slPct = getStopLossPct(style);
                int ordQty = ((Number) h.getOrDefault("orderableQty", 0)).intValue();
                double ret = parseDouble(String.valueOf(h.getOrDefault("returnRate", 0)));
                double avgPrice = parseDouble(String.valueOf(h.getOrDefault("avgPrice", 0)));
                if (ordQty <= 0) continue;

                double peakRet = peakReturnRates.merge(code, ret, Math::max);
                boolean isStop = ret <= slPct;
                boolean isTrailing = (peakRet >= 5.0) && ((peakRet - ret) >= 2.5) && (ret > 0.0);
                boolean isLimitUpTake = !"LONG".equals(style) && ret >= 25.0;
                boolean isTake = ret >= tpPct || isLimitUpTake || isTrailing;
                if (isStop || isTake) {
                    Map<String, Object> ordRes = placeOrder(code, "SELL", ordQty, 0L, "01");
                    if (Boolean.TRUE.equals(ordRes.get("success"))) {
                        peakReturnRates.remove(code);
                        double estPrice = parseDouble(String.valueOf(h.getOrDefault("currentPrice", 0)));
                        String odno = String.valueOf(ordRes.getOrDefault("orderNo", ""));
                        Map<String, Object> exec = fetchExecutionByOrderNo(odno, code, ordQty, estPrice);
                        String fillStatus = String.valueOf(exec.getOrDefault("fillStatus", "PENDING"));
                        boolean confirmedFill = "FILLED".equals(fillStatus) || "PARTIAL".equals(fillStatus);
                        int recQty = confirmedFill ? ((Number) exec.get("execQty")).intValue() : 0;
                        if (isStop && confirmedFill && recQty > 0) recordDailyStopLoss(odno);
                        double recPrice = parseDouble(String.valueOf(exec.get("execPrice")));
                        long recAmt = confirmedFill ? Math.round(recPrice * recQty) : 0L;
                        long pnl = confirmedFill ? Math.round((recPrice - avgPrice) * recQty) : 0L;
                        String fillTag = String.valueOf(exec.getOrDefault("fillTag", "접수대기·체결확인중"));
                        String ordDate = LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.BASIC_ISO_DATE);
                        String tag = isStop ? String.format("1분 자동손절(%.1f%%)", slPct)
                                : (isTrailing ? String.format("1분 트레일링스탑(최고%+.1f%%→%+.1f%%)", peakRet, ret)
                                : (isLimitUpTake ? "1분 상한가권익절(+25%↑)" : String.format("1분 자동익절(%+.1f%%)", tpPct)));
                        String actionStr = String.format("[%s/%s/%s] %s %d주 @%,.0f원 (%.2f%%, 주문일:%s%s)",
                                style, tag, fillTag, name, confirmedFill ? recQty : ordQty, recPrice, ret, ordDate, odno.isEmpty() ? "" : ", #" + odno);
                        lastAutoAction = String.format("%s · %s",
                                LocalDateTime.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm:ss")),
                                actionStr);
                        try {
                            paperMapper.insertTrade(KIS_LOG_USR_ID, code, name, "SELL", recQty, recPrice, recAmt, 0L, pnl, actionStr);
                            paperMapper.insertLog(KIS_LOG_USR_ID,
                                    String.format("1분 실시간 감시 트리거 · %s 현재 수익률 %+.2f%%", name, ret),
                                    actionStr);
                        } catch (Exception ignored) {}
                        recordTradeLineage("", code, name, "SELL", 0.0, 0.0, 0.0,
                                estPrice, estPrice, confirmedFill ? recPrice : 0.0, ordQty, confirmedFill ? recQty : 0,
                                fillStatus, ordDate, odno, actionStr);
                    }
                }
            }
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Realtime monitor error: {}", e.getMessage());
        }
    }

    /**
     * [v55.6] 주문번호(ODNO) 기준 KIS 당일 실체결가/실체결수량 단건 확인 (VTTC8001R, 최대 2회 조회)
     */
    private Map<String, Object> fetchExecutionByOrderNo(String orderNo, String stockCode, int ordQty, double fallbackPrice) {
        Map<String, Object> res = new HashMap<>();
        res.put("filled", false);
        res.put("fillStatus", "PENDING");
        res.put("fillTag", "접수대기·체결확인중");
        res.put("execQty", 0);
        res.put("execPrice", fallbackPrice);
        if (!isConfigured() || orderNo == null || orderNo.isBlank()) return res;

        String today = LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("yyyyMMdd"));
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                Thread.sleep(attempt == 0 ? 450 : 750);
                String ordUrl = UriComponentsBuilder.fromHttpUrl(baseUrl + "/uapi/domestic-stock/v1/trading/inquire-daily-ccld")
                        .queryParam("CANO", cano)
                        .queryParam("ACNT_PRDT_CD", acntPrdtCd)
                        .queryParam("INQR_STRT_DT", today)
                        .queryParam("INQR_END_DT", today)
                        .queryParam("SLL_BUY_DVSN_CD", "00")
                        .queryParam("INQR_DVSN", "00")
                        .queryParam("PDNO", stockCode == null ? "" : stockCode)
                        .queryParam("CCLD_DVSN", "00")
                        .queryParam("ORD_GNO_BRNO", "")
                        .queryParam("ODNO", orderNo)
                        .queryParam("INQR_DVSN_3", "00")
                        .queryParam("INQR_DVSN_1", "")
                        .queryParam("CTX_AREA_FK100", "")
                        .queryParam("CTX_AREA_NK100", "")
                        .toUriString();
                ResponseEntity<String> ordRes = callVtsWithRetry(
                        ordUrl, HttpMethod.GET, new HttpEntity<>(createAuthHeaders("VTTC8001R")));
                JsonNode ordRoot = objectMapper.readTree(ordRes.getBody());
                if ("0".equals(ordRoot.path("rt_cd").asText(""))) {
                    JsonNode arr = ordRoot.path("output1");
                    if (arr.isArray()) {
                        for (JsonNode o : arr) {
                            if (orderNo.equals(o.path("odno").asText(""))) {
                                int apiOrdQty = (int) parseDouble(o.path("ord_qty").asText(String.valueOf(ordQty)));
                                int targetQty = apiOrdQty > 0 ? apiOrdQty : ordQty;
                                int execQty = (int) parseDouble(o.path("tot_ccld_qty").asText("0"));
                                int rmnQty = (int) parseDouble(o.path("rmn_qty").asText("0"));
                                double execPrice = parseDouble(o.path("avg_prvs").asText("0"));
                                String cnclYn = o.path("cncl_yn").asText("N").trim();
                                if (execQty > 0 && execPrice > 0) {
                                    res.put("execQty", execQty);
                                    res.put("execPrice", execPrice);
                                    if (execQty >= targetQty && targetQty > 0) {
                                        res.put("filled", true);
                                        res.put("fillStatus", "FILLED");
                                        res.put("fillTag", "실체결");
                                        return res;
                                    }
                                    res.put("filled", false);
                                    res.put("fillStatus", "PARTIAL");
                                    res.put("fillTag", String.format("부분체결·체결확인중(%d/%d주)", execQty, targetQty));
                                } else if ("Y".equalsIgnoreCase(cnclYn) || (execQty == 0 && rmnQty == 0 && apiOrdQty > 0)) {
                                    res.put("filled", false);
                                    res.put("fillStatus", "CANCELLED");
                                    res.put("fillTag", "취소확인");
                                    res.put("execQty", 0);
                                    return res;
                                }
                            }
                        }
                    }
                }
            } catch (Exception e) {
                log.warn(">>> [KIS VTS] Exec confirm warning (odno={}): {}", orderNo, e.getMessage());
            }
        }
        return res;
    }

    private Double fetchIndexChangeRate(String indexCode) {
        try {
            StockPriceDto dto = kisStockService.fetchUnifiedCurrentPrice(indexCode, "IDX").block();
            if (dto != null && dto.getChangeRate() != null && !dto.getChangeRate().isBlank()) {
                return parseDouble(dto.getChangeRate());
            }
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Index rate fetch warning ({}): {}", indexCode, e.getMessage());
        }
        return null;
    }

    /**
     * [v17.34 / v55.6] 매수 직전 실시간 캔들·이평선(MA5/MA20)·거래량·윗꼬리 매매 기법 검증 (시세 실패 시 차단)
     */
    private Map<String, Object> evaluateLiveCandleEntry(String code, String name, double fallbackPrice) {
        Map<String, Object> res = new HashMap<>();
        res.put("blocked", true);
        res.put("livePrice", 0.0);
        res.put("reason", "실시간 시세 조회 실패 · 안전 보류");
        try {
            StockPriceDto p = kisStockService.fetchCurrentPrice(code).block();
            if (p == null) return res;

            double cur = parseDouble(p.getCurrentPrice());
            double open = parseDouble(p.getOpen());
            double high = parseDouble(p.getHigh());
            double chgRate = parseDouble(p.getChangeRate());
            double vol = parseDouble(p.getVolume());
            if (cur <= 0) return res;
            res.put("blocked", false);
            res.put("livePrice", cur);
            res.put("reason", "실시간 시세 확인");

            // 1. 위험/경고/정지/관리 종목 차단
            String warn = (p.getMarketWarning() != null ? p.getMarketWarning() : "") + " " + (p.getStockStatus() != null ? p.getStockStatus() : "");
            if (warn.contains("경고") || warn.contains("위험") || warn.contains("정지") || warn.contains("관리")) {
                res.put("blocked", true);
                res.put("reason", "시장경보/관리종목 제외");
                return res;
            }

            // 2. 긴 윗꼬리(피뢰침 고점 매도세) 차단
            double upperTailPct = (high > 0 && high > cur) ? ((high - cur) / high) * 100.0 : 0.0;
            if (upperTailPct >= 4.0) {
                res.put("blocked", true);
                res.put("reason", String.format("고점대비 윗꼬리(-%.1f%%) 매도압력", upperTailPct));
                return res;
            }

            // 3. 당일 급락/음봉 투매 구간 차단
            boolean isYang = (open <= 0) || (cur >= open);
            if (chgRate <= -3.5 || (!isYang && chgRate <= -1.5)) {
                res.put("blocked", true);
                res.put("reason", String.format("당일 약세음봉(%.2f%%) 투매구간", chgRate));
                return res;
            }

            // 3-2. 장중 실시간 프로그램·외국인 수급 필터
            long progNet = Math.round(parseDouble(p.getProgramNet()));
            long frgnNet = Math.round(parseDouble(p.getForeignNet()));
            if (progNet < 0 && frgnNet < 0 && (progNet + frgnNet) <= -50_000L) {
                res.put("blocked", true);
                res.put("reason", String.format("장중 외인·프로그램 동반순매도(%,d주)", progNet + frgnNet));
                return res;
            }
            String supplyTag = (progNet > 0 && frgnNet > 0) ? "외인·프로그램 동반순매수"
                    : (progNet > 0 ? "프로그램 순매수" : (frgnNet > 0 ? "외국인 순매수" : "수급보통"));

            // 4. 최근 20일 일봉 기반 MA5 / MA20 / 볼린저밴드(20,2) / RSI(14) / 평균거래량 검증
            double ma5 = 0.0, ma20 = 0.0, avgVol20 = 0.0, bbUpper = 0.0, rsi14 = 50.0;
            try {
                List<StockChartDto> candles = kisStockService.fetchUnifiedChart(code, "J", "1D").block();
                if (candles != null && candles.size() >= 5) {
                    int n = candles.size();
                    int c5 = Math.min(5, n);
                    double s5 = 0.0;
                    for (int i = n - c5; i < n; i++) s5 += parseDouble(candles.get(i).getClose());
                    ma5 = s5 / c5;

                    int c20 = Math.min(20, n);
                    double s20 = 0.0, v20 = 0.0;
                    for (int i = n - c20; i < n; i++) {
                        s20 += parseDouble(candles.get(i).getClose());
                        v20 += parseDouble(candles.get(i).getVolume());
                    }
                    ma20 = s20 / c20;
                    avgVol20 = v20 / c20;

                    if (c20 >= 10 && ma20 > 0) {
                        double varSum = 0.0;
                        for (int i = n - c20; i < n; i++) {
                            double diff = parseDouble(candles.get(i).getClose()) - ma20;
                            varSum += diff * diff;
                        }
                        double std20 = Math.sqrt(varSum / c20);
                        bbUpper = ma20 + (2.0 * std20);
                    }

                    if (n >= 15) {
                        double gainSum = 0.0, lossSum = 0.0;
                        for (int i = n - 14; i < n; i++) {
                            double prevC = parseDouble(candles.get(i - 1).getClose());
                            double curC = parseDouble(candles.get(i).getClose());
                            double d = curC - prevC;
                            if (d > 0) gainSum += d;
                            else lossSum += Math.abs(d);
                        }
                        double avgGain = gainSum / 14.0;
                        double avgLoss = lossSum / 14.0;
                        rsi14 = (avgLoss == 0.0) ? 100.0 : (100.0 - (100.0 / (1.0 + (avgGain / avgLoss))));
                    }
                }
            } catch (Exception ignored) {}

            double volRatio = (avgVol20 > 0 && vol > 0) ? (vol / avgVol20) : 1.0;

            // 5. RSI(14) 과매수 꼭지 경계 차단
            if (rsi14 >= 78.0 && (!isYang || volRatio < 1.2)) {
                res.put("blocked", true);
                res.put("reason", String.format("RSI(14) %.1f 과매수 꼭지 경계", rsi14));
                return res;
            }

            // 6. 볼린저밴드 상단(+3%↑) 과돌파 음봉 반전 차단
            if (bbUpper > 0 && cur > bbUpper * 1.03 && !isYang) {
                res.put("blocked", true);
                res.put("reason", "볼린저 상단 과열 음봉반전");
                return res;
            }

            // 7. 5일선 -2% 이상 이탈 역배열 차단
            if (ma5 > 0 && cur < ma5 * 0.98) {
                res.put("blocked", true);
                res.put("reason", String.format("5일선 하회(%.1f%%) 단기약세", ((cur - ma5) / ma5) * 100.0));
                return res;
            }

            // 8. +8% 이상 급등 추격 시: 양봉 + 짧은 윗꼬리(<2.5%) + 거래량 1.3배↑ 돌파 캔들만 허용
            if (chgRate >= 8.0) {
                if (!isYang || upperTailPct >= 2.5 || (avgVol20 > 0 && volRatio < 1.3)) {
                    res.put("blocked", true);
                    res.put("reason", String.format("급등(+%.1f%%) 돌파조건 미달(거래량 %.1f배·윗꼬리 %.1f%%)", chgRate, volRatio, upperTailPct));
                    return res;
                }
            }

            // 9. 20일선 +28% 이상 과열 음봉 차단
            if (ma20 > 0 && cur > ma20 * 1.28 && !isYang) {
                res.put("blocked", true);
                res.put("reason", String.format("20일선 과열(+%.1f%%) 음봉전환", ((cur - ma20) / ma20) * 100.0));
                return res;
            }

            // 10. 호가창 스프레드(>0.8%) 및 매수잔량 부족 체크
            String obTag = "";
            try {
                Map<String, Object> ob = kisStockService.fetchOrderBook(code).block();
                if (ob != null && !ob.isEmpty()) {
                    @SuppressWarnings("unchecked")
                    List<Map<String, Long>> asks = (List<Map<String, Long>>) ob.get("asks");
                    @SuppressWarnings("unchecked")
                    List<Map<String, Long>> bids = (List<Map<String, Long>>) ob.get("bids");
                    long totAsk = ((Number) ob.getOrDefault("totalAskpRsqn", 0L)).longValue();
                    long totBid = ((Number) ob.getOrDefault("totalBidpRsqn", 0L)).longValue();
                    if (asks != null && !asks.isEmpty() && bids != null && !bids.isEmpty()) {
                        long bestAsk = asks.get(0).getOrDefault("price", 0L);
                        long bestBid = bids.get(0).getOrDefault("price", 0L);
                        if (bestBid > 0 && bestAsk > bestBid) {
                            double spreadPct = ((double) (bestAsk - bestBid) / bestBid) * 100.0;
                            if (spreadPct > 0.8) {
                                res.put("blocked", true);
                                res.put("reason", String.format("호가 스프레드 과다(%.2f%%)", spreadPct));
                                return res;
                            }
                        }
                    }
                    if (totBid <= 0 || (totAsk > 0 && totBid < totAsk * 0.1 && totBid < 500)) {
                        res.put("blocked", true);
                        res.put("reason", "호가 매수잔량 빈약(슬리피지 주의)");
                        return res;
                    }
                    obTag = " · 호가안정";
                }
            } catch (Exception ignored) {}

            String bbTag = (bbUpper > 0 && cur >= bbUpper && isYang && volRatio >= 1.3) ? " · BB상단돌파"
                    : ((ma20 > 0 && cur >= ma20 * 0.985 && cur <= ma20 * 1.03 && isYang) ? " · BB중심선눌림목" : "");
            String maDesc = ma5 > 0 ? String.format("MA5 %+.1f%%", ((cur - ma5) / ma5) * 100.0) : "추세양호";
            res.put("reason", String.format("실시간 %,.0f원(%+.2f%%) · %s · %s · RSI %.0f · 거래량 %.1f배 · %s%s%s",
                    cur, chgRate, isYang ? "양봉" : "보합", maDesc, rsi14, volRatio, supplyTag, bbTag, obTag));
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Candle entry check fallback ({}): {}", name, e.getMessage());
        }
        return res;
    }

    public List<Map<String, Object>> getDailyHistory(String startDate, String endDate) {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        String end = (endDate == null || endDate.isBlank()) ? today.toString() : endDate.trim();
        String start = (startDate == null || startDate.isBlank()) ? today.minusDays(30).toString() : startDate.trim();
        try {
            return paperMapper.findKisDailyPerformance(start, end);
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Daily history query error: {}", e.getMessage());
            return Collections.emptyList();
        }
    }

    private void recordDailySnapshot(Map<String, Object> summary, int holdingsCount) {
        try {
            LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
            // 주말 및 DB 지정 공휴일(성탄절·신정 등)에는 일별 스냅샷을 기록하지 않음
            if (today.getDayOfWeek() == java.time.DayOfWeek.SATURDAY || today.getDayOfWeek() == java.time.DayOfWeek.SUNDAY) {
                return;
            }
            String todayStr = today.toString();
            try {
                Integer holCnt = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM market_holidays WHERE holiday_date = ?", Integer.class, todayStr);
                if (holCnt != null && holCnt > 0) return;
            } catch (Exception ignored) {}

            long totalAssets = Math.round(parseDouble(String.valueOf(summary.getOrDefault("totalAssets", 0))));
            if (totalAssets <= 0) return;

            long cashBalance = Math.round(parseDouble(String.valueOf(summary.getOrDefault("d2CashBalance", summary.getOrDefault("cashBalance", 0)))));
            long stockEvalTotal = Math.round(parseDouble(String.valueOf(summary.getOrDefault("stockEvalTotal", 0))));
            long purchaseTotal = Math.round(parseDouble(String.valueOf(summary.getOrDefault("purchaseTotal", 0))));
            long evalPnl = Math.round(parseDouble(String.valueOf(summary.getOrDefault("evalPnl", 0))));

            long prevAssets = 100_000_000L;
            Map<String, Object> prevRow = paperMapper.findLatestKisDailyBefore(todayStr);
            if (prevRow != null && prevRow.get("totalAssets") != null) {
                long p = ((Number) prevRow.get("totalAssets")).longValue();
                if (p > 0) prevAssets = p;
            }
            long dailyPnl = totalAssets - prevAssets;
            double dailyReturnRate = Math.round(((double) dailyPnl / prevAssets) * 10000.0) / 100.0;
            double cumReturnRate = Math.round(((double) (totalAssets - 100_000_000L) / 100_000_000L) * 10000.0) / 100.0;

            paperMapper.upsertKisDailyPerformance(
                    todayStr, totalAssets, cashBalance, stockEvalTotal, purchaseTotal,
                    evalPnl, dailyPnl, dailyReturnRate, cumReturnRate, holdingsCount
            );
        } catch (Exception e) {
            log.warn(">>> [KIS VTS] Daily snapshot save warning: {}", e.getMessage());
        }
    }

    /**
     * [v57.5] 평일 15:45 KST KIS VTTC8001R 당일 실체결 내역 자동 동기화 (17:00 VTS 일마감 전)
     * - 접수대기/체결확인중으로 저장된 주문은 실체결 수량/단가로 보정
     * - HTS/MTS 수동 주문 등 DB에 누락된 체결은 [KIS체결동기화/수동주문] 태그로 보충
     */
    @Scheduled(cron = "0 45 15 * * MON-FRI", zone = "Asia/Seoul")
    public void syncTodayExecutedOrdersToDb() {
        syncTodayExecutedOrdersInternal();
    }

    private boolean syncTodayExecutedOrdersInternal() {
        try {
            if (!isConfigured()) return false;
            LocalDate todayDate = LocalDate.now(ZoneId.of("Asia/Seoul"));
            String startDt = todayDate.minusDays(7).format(DateTimeFormatter.BASIC_ISO_DATE);
            String today = todayDate.format(DateTimeFormatter.BASIC_ISO_DATE);
            String ordUrl = UriComponentsBuilder.fromHttpUrl(baseUrl + "/uapi/domestic-stock/v1/trading/inquire-daily-ccld")
                    .queryParam("CANO", cano)
                    .queryParam("ACNT_PRDT_CD", acntPrdtCd)
                    .queryParam("INQR_STRT_DT", startDt)
                    .queryParam("INQR_END_DT", today)
                    .queryParam("SLL_BUY_DVSN_CD", "00")
                    .queryParam("INQR_DVSN", "00")
                    .queryParam("PDNO", "")
                    .queryParam("CCLD_DVSN", "00") // 전체 주문 조회 (미체결/부분체결/완전체결/취소 모두 대조)
                    .queryParam("ORD_GNO_BRNO", "")
                    .queryParam("ODNO", "")
                    .queryParam("INQR_DVSN_3", "00")
                    .queryParam("INQR_DVSN_1", "")
                    .queryParam("CTX_AREA_FK100", "")
                    .queryParam("CTX_AREA_NK100", "")
                    .toUriString();

            ResponseEntity<String> ordRes = callVtsWithRetry(
                    ordUrl, HttpMethod.GET, new HttpEntity<>(createAuthHeaders("VTTC8001R")));
            JsonNode root = objectMapper.readTree(ordRes.getBody());
            if (!"0".equals(root.path("rt_cd").asText(""))) {
                log.warn(">>> [KIS VTS Sync] VTTC8001R non-zero rt_cd={} msg={}",
                        root.path("rt_cd").asText(""), root.path("msg1").asText(""));
                return false;
            }
            JsonNode arr = root.path("output1");
            if (!arr.isArray() || arr.isEmpty()) {
                log.info(">>> [KIS VTS Sync] 최근 7일 주문 내역 없음 (0건)");
                return true;
            }

            int updated = 0, inserted = 0;
            for (JsonNode o : arr) {
                String odno = o.path("odno").asText("").trim();
                String ordDt = o.path("ord_dt").asText(today).trim();
                String code = o.path("pdno").asText("").trim();
                String name = o.path("prdt_name").asText(code).trim();
                String side = "02".equals(o.path("sll_buy_dvsn_cd").asText("")) ? "BUY" : "SELL";
                int ordQty = (int) parseDouble(o.path("ord_qty").asText("0"));
                int execQty = (int) parseDouble(o.path("tot_ccld_qty").asText("0"));
                int rmnQty = (int) parseDouble(o.path("rmn_qty").asText("0"));
                double execPrice = parseDouble(o.path("avg_prvs").asText("0"));
                String cnclYn = o.path("cncl_yn").asText("N").trim();
                if (odno.isEmpty() || code.isEmpty()) continue;

                boolean isCancelled = ("Y".equalsIgnoreCase(cnclYn) && execQty == 0) || (execQty == 0 && rmnQty == 0 && ordQty > 0);
                boolean isPartial = execQty > 0 && ordQty > 0 && execQty < ordQty;
                boolean isFilled = execQty > 0 && (ordQty <= 0 || execQty >= ordQty);

                String ordTmd = o.path("ord_tmd").asText("").trim();
                String tradeDateIso = ordDt.matches("\\d{8}")
                        ? ordDt.substring(0, 4) + "-" + ordDt.substring(4, 6) + "-" + ordDt.substring(6, 8)
                        : todayDate.toString();
                String cutoffDt = ordTmd.matches("\\d{6}")
                        ? tradeDateIso + " " + ordTmd.substring(0, 2) + ":" + ordTmd.substring(2, 4) + ":" + ordTmd.substring(4, 6)
                        : null;

                long amt = Math.round(execPrice * execQty);
                String p1 = "%#" + odno + ")%";
                String p2 = "%#" + odno + " %";
                String p3 = "%#" + odno;
                String p4 = "%(" + odno + ")%";
                String ordDtLike = "%주문일:" + ordDt + "%";
                List<Map<String, Object>> existing = jdbcTemplate.queryForList(
                        "SELECT id, reason, realized_pnl FROM ai_paper_trades " +
                        "WHERE usr_id = ? AND (reason LIKE ? OR reason LIKE ? OR reason LIKE ? OR reason LIKE ?) " +
                        "  AND (DATE(traded_at) = ? OR reason LIKE ?) " +
                        "ORDER BY id DESC LIMIT 1",
                        KIS_LOG_USR_ID, p1, p2, p3, p4, tradeDateIso, ordDtLike);

                Long targetId = null;
                if (!existing.isEmpty()) {
                    targetId = ((Number) existing.get(0).get("id")).longValue();
                }

                boolean hasCost = false;
                long calcPnl = 0L;
                if ("SELL".equals(side) && execQty > 0 && execPrice > 0) {
                    try {
                        // 거래 시각(traded_at) 기준 순서로 재생하고 id는 동일 시각 정렬 보조로 사용
                        List<Map<String, Object>> history = null;
                        if (targetId != null && cutoffDt != null) {
                            history = jdbcTemplate.queryForList(
                                    "SELECT side, quantity, price FROM ai_paper_trades " +
                                    "WHERE usr_id = ? AND stock_code = ? AND id <> ? " +
                                    "  AND (traded_at < ? OR (traded_at = ? AND id < ?)) " +
                                    "  AND quantity > 0 AND price > 0 " +
                                    "ORDER BY traded_at ASC, id ASC",
                                    KIS_LOG_USR_ID, code, targetId, cutoffDt, cutoffDt, targetId);
                        } else if (targetId != null) {
                            history = jdbcTemplate.queryForList(
                                    "SELECT side, quantity, price FROM ai_paper_trades " +
                                    "WHERE usr_id = ? AND stock_code = ? AND id < ? AND quantity > 0 AND price > 0 " +
                                    "ORDER BY traded_at ASC, id ASC",
                                    KIS_LOG_USR_ID, code, targetId);
                        } else if (cutoffDt != null) {
                            history = jdbcTemplate.queryForList(
                                    "SELECT side, quantity, price FROM ai_paper_trades " +
                                    "WHERE usr_id = ? AND stock_code = ? AND traded_at <= ? AND quantity > 0 AND price > 0 " +
                                    "ORDER BY traded_at ASC, id ASC",
                                    KIS_LOG_USR_ID, code, cutoffDt);
                        }
                        if (history != null) {
                            double posQty = 0.0;
                            double posCost = 0.0;
                            for (Map<String, Object> hr : history) {
                                String hs = String.valueOf(hr.getOrDefault("side", ""));
                                double hq = parseDouble(String.valueOf(hr.getOrDefault("quantity", 0)));
                                double hp = parseDouble(String.valueOf(hr.getOrDefault("price", 0)));
                                if ("BUY".equalsIgnoreCase(hs)) {
                                    posQty += hq;
                                    posCost += hq * hp;
                                } else if ("SELL".equalsIgnoreCase(hs) && posQty > 0) {
                                    double avgPx = posCost / posQty;
                                    double sellQ = Math.min(hq, posQty);
                                    posQty -= sellQ;
                                    posCost -= sellQ * avgPx;
                                    if (posQty <= 0.0001) {
                                        posQty = 0.0;
                                        posCost = 0.0;
                                    }
                                }
                            }
                            if (posQty > 0 && posCost > 0) {
                                double avgBuyPx = posCost / posQty;
                                calcPnl = Math.round((execPrice - avgBuyPx) * execQty);
                                hasCost = true;
                            }
                        }
                    } catch (Exception ignored) {}
                }

                if (!existing.isEmpty()) {
                    String r = String.valueOf(existing.get(0).getOrDefault("reason", ""));
                    if (r.contains("접수대기") || r.contains("체결확인중") || r.contains("부분체결")) {
                        Long id = targetId;
                        if (isCancelled) {
                            String newReason = r.replaceAll("부분체결·체결확인중\\([^)]*\\)|부분체결\\([^)]*\\)|접수대기·체결확인중|체결확인중", "취소확인");
                            jdbcTemplate.update(
                                    "UPDATE ai_paper_trades SET quantity = 0, total_amount = 0, realized_pnl = 0, reason = ? WHERE id = ?",
                                    newReason, id);
                            updated++;
                        } else if (isFilled || isPartial) {
                            String statusLabel = isFilled ? "실체결동기화" : String.format("부분체결(%d/%d주)", execQty, ordQty);
                            String newReason = r.replaceAll("부분체결·체결확인중\\([^)]*\\)|부분체결\\([^)]*\\)|접수대기·체결확인중|체결확인중", statusLabel);
                            if ("SELL".equals(side) && hasCost) {
                                jdbcTemplate.update(
                                        "UPDATE ai_paper_trades SET quantity = ?, price = ?, total_amount = ?, realized_pnl = ?, reason = ? WHERE id = ?",
                                        execQty, execPrice, amt, calcPnl, newReason, id);
                            } else {
                                jdbcTemplate.update(
                                        "UPDATE ai_paper_trades SET quantity = ?, price = ?, total_amount = ?, reason = ? WHERE id = ?",
                                        execQty, execPrice, amt, newReason, id);
                            }
                            if ("SELL".equals(side) && (isFilled || isPartial) && execQty > 0
                                    && r.contains("손절")
                                    && LocalDate.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.BASIC_ISO_DATE).equals(ordDt)) {
                                recordDailyStopLoss(odno);
                            }
                            updated++;
                        }
                    }
                    // [v59.1] 체결 리니지 상태/실체결가/슬리피지 동기화
                    try {
                        ensureLineageTable();
                        String lStatus = isCancelled ? "CANCELLED" : (isFilled ? "FILLED" : (isPartial ? "PARTIAL" : "PENDING"));
                        jdbcTemplate.update(
                                "UPDATE ai_trade_lineage SET exec_price = ?, exec_qty = ?, fill_status = ?, " +
                                "  slippage_pct = CASE WHEN order_price > 0 AND ? > 0 THEN ROUND(((? - order_price) / order_price) * 100, 2) ELSE slippage_pct END " +
                                "WHERE order_date = ? AND order_no = ?",
                                execPrice, execQty, lStatus, execPrice, execPrice, ordDt, odno);
                    } catch (Exception ignored) {}
                } else if ((isFilled || isPartial) && execQty > 0 && execPrice > 0) {
                    String statusTag = isFilled ? "실체결동기화" : String.format("부분체결(%d/%d주)", execQty, ordQty);
                    String costTag = ("SELL".equals(side) && !hasCost) ? "/원가미확인" : "";
                    String reason = String.format("[KIS체결동기화/%s/수동주문%s] %s %d주 @%,.0f원 (주문일:%s, #%s)",
                            statusTag, costTag, name, execQty, execPrice, ordDt, odno);
                    if (cutoffDt != null) {
                        jdbcTemplate.update(
                                "INSERT INTO ai_paper_trades (usr_id, stock_code, stock_name, side, quantity, price, total_amount, fee, realized_pnl, reason, traded_at) " +
                                "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)",
                                KIS_LOG_USR_ID, code, name, side, execQty, execPrice, amt, hasCost ? calcPnl : 0L, reason, cutoffDt);
                    } else {
                        paperMapper.insertTrade(KIS_LOG_USR_ID, code, name, side, execQty, execPrice, amt, 0L, hasCost ? calcPnl : 0L, reason);
                    }
                    inserted++;
                }
            }
            log.info(">>> [KIS VTS Sync] 완료: 상태 보정 {}건 / 누락 체결 추가 {}건", updated, inserted);
            return true;
        } catch (Exception e) {
            log.warn(">>> [KIS VTS Sync] 동기화 경고: {}", e.getMessage());
            return false;
        }
    }

    private volatile boolean lineageTableReady = false;

    private void ensureLineageTable() {
        if (lineageTableReady) return;
        try {
            jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS ai_trade_lineage (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    run_at VARCHAR(32) DEFAULT '',
                    stock_code VARCHAR(16) NOT NULL,
                    stock_name VARCHAR(64) DEFAULT '',
                    action_type VARCHAR(16) NOT NULL,
                    total_score DOUBLE DEFAULT 0,
                    ai_score DOUBLE DEFAULT 0,
                    smart_score DOUBLE DEFAULT 0,
                    ref_price DOUBLE DEFAULT 0,
                    order_price DOUBLE DEFAULT 0,
                    exec_price DOUBLE DEFAULT 0,
                    slippage_pct DOUBLE DEFAULT NULL,
                    ord_qty INT DEFAULT 0,
                    exec_qty INT DEFAULT 0,
                    fill_status VARCHAR(24) DEFAULT '',
                    order_date VARCHAR(8) DEFAULT '',
                    order_no VARCHAR(32) DEFAULT '',
                    reason VARCHAR(500) DEFAULT '',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    KEY idx_atl_ord (order_date, order_no),
                    KEY idx_atl_code (stock_code, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            """);
            lineageTableReady = true;
        } catch (Exception e) {
            log.debug(">>> [Lineage] table init warn: {}", e.getMessage());
        }
    }

    private void recordTradeLineage(String runAt, String code, String name, String actionType,
                                    double totalScore, double aiScore, double smartScore,
                                    double refPrice, double orderPrice, double execPrice,
                                    int ordQty, int execQty, String fillStatus,
                                    String orderDate, String orderNo, String reason) {
        try {
            ensureLineageTable();
            Double slip = (orderPrice > 0 && execPrice > 0 && ("FILLED".equals(fillStatus) || "PARTIAL".equals(fillStatus)))
                    ? Math.round(((execPrice - orderPrice) / orderPrice) * 10000.0) / 100.0
                    : null;
            String safeReason = (reason != null && reason.length() > 490) ? reason.substring(0, 490) : (reason == null ? "" : reason);
            jdbcTemplate.update(
                    "INSERT INTO ai_trade_lineage (run_at, stock_code, stock_name, action_type, total_score, ai_score, smart_score, " +
                    "ref_price, order_price, exec_price, slippage_pct, ord_qty, exec_qty, fill_status, order_date, order_no, reason) " +
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    runAt == null ? "" : runAt, code, name, actionType, totalScore, aiScore, smartScore,
                    refPrice, orderPrice, execPrice, slip, ordQty, execQty, fillStatus == null ? "" : fillStatus,
                    orderDate == null ? "" : orderDate, orderNo == null ? "" : orderNo, safeReason);
        } catch (Exception e) {
            log.debug(">>> [Lineage] insert warn: {}", e.getMessage());
        }
    }

    private double parseDouble(String s) {
        try {
            return (s == null || s.isBlank()) ? 0.0 : Double.parseDouble(s.trim());
        } catch (Exception e) {
            return 0.0;
        }
    }
}
