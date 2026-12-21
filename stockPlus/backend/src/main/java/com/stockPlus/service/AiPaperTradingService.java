package com.stockPlus.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stockPlus.domain.StockPriceDto;
import com.stockPlus.mapper.AdminMapper;
import com.stockPlus.mapper.AiPaperTradingMapper;
import com.stockPlus.mapper.UserMarketInsightMapper;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.DayOfWeek;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.*;

@Service
@RequiredArgsConstructor
public class AiPaperTradingService {

    private static final Logger log = LoggerFactory.getLogger(AiPaperTradingService.class);
    private static final long INITIAL_SEED = 10_000_000L;
    private static final double BUY_FEE_RATE = 0.00015;      // 매수 위탁수수료 0.015%
    private static final double SELL_FEE_TAX_RATE = 0.00195; // 매도 수수료 0.015% + 증권거래세 0.18% = 0.195%
    private static final double AUTO_STOP_LOSS_PCT = -3.0;   // 1분 감시 자동 손절 기준 (-3.0%)

    private final AiPaperTradingMapper paperMapper;
    private final AdminMapper adminMapper;
    private final UserMarketInsightMapper insightMapper;
    private final KisStockService kisStockService;
    private final KisVtsTradeService kisVtsTradeService;
    private final GeminiService geminiService;
    private final ObjectMapper objectMapper;

    private String getCurrentUsrId() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || "anonymousUser".equals(auth.getName())) {
            return "bluetrio";
        }
        return auth.getName();
    }

    /**
     * 한국 정규장 투자 허용 시간 여부 확인 (평일 09:00 ~ 15:20 KST)
     */
    public boolean isMarketOpenNow() {
        ZonedDateTime nowKst = ZonedDateTime.now(ZoneId.of("Asia/Seoul"));
        DayOfWeek dow = nowKst.getDayOfWeek();
        if (dow == DayOfWeek.SATURDAY || dow == DayOfWeek.SUNDAY) {
            return false;
        }
        LocalTime t = nowKst.toLocalTime();
        return !t.isBefore(LocalTime.of(9, 0)) && !t.isAfter(LocalTime.of(15, 20));
    }

    private Map<String, Object> ensureAccount(String usrId) {
        Map<String, Object> acc = paperMapper.findAccount(usrId);
        if (acc == null) {
            paperMapper.insertAccount(usrId, INITIAL_SEED);
            acc = paperMapper.findAccount(usrId);
        }
        return acc;
    }

    /**
     * AI 모의투자 대시보드 전체 현황 조회 (실시간 KIS 현재가 반영)
     */
    public Map<String, Object> getDashboard() {
        String usrId = getCurrentUsrId();
        Map<String, Object> account = ensureAccount(usrId);
        List<Map<String, Object>> rawHoldings = paperMapper.findHoldings(usrId);

        long cashBalance = ((Number) account.get("cashBalance")).longValue();
        long initialCash = ((Number) account.get("initialCash")).longValue();
        long realizedPnl = ((Number) account.get("realizedPnl")).longValue();

        long stockEvalTotal = 0L;
        long stockCostTotal = 0L;
        List<Map<String, Object>> enrichedHoldings = new ArrayList<>();

        for (Map<String, Object> h : rawHoldings) {
            String code = String.valueOf(h.get("stockCode"));
            String name = String.valueOf(h.get("stockName"));
            int qty = ((Number) h.get("quantity")).intValue();
            double avgPrice = ((Number) h.get("avgPrice")).doubleValue();

            double curPrice = avgPrice;
            double changeRate = 0.0;
            try {
                StockPriceDto priceDto = kisStockService.fetchCurrentPrice(code).block();
                if (priceDto != null && priceDto.getCurrentPrice() != null) {
                    double parsed = Double.parseDouble(priceDto.getCurrentPrice().replace(",", ""));
                    if (parsed > 0) curPrice = parsed;
                    if (priceDto.getChangeRate() != null) {
                        changeRate = Double.parseDouble(priceDto.getChangeRate().replace(",", ""));
                    }
                }
            } catch (Exception e) {
                log.warn("Price lookup failed for {}: {}", code, e.getMessage());
            }

            long evalAmount = Math.round(curPrice * qty);
            long costAmount = Math.round(avgPrice * qty);
            long unrealizedPnl = evalAmount - costAmount;
            double returnRate = costAmount > 0 ? ((double) unrealizedPnl / costAmount) * 100.0 : 0.0;

            stockEvalTotal += evalAmount;
            stockCostTotal += costAmount;

            Map<String, Object> row = new LinkedHashMap<>(h);
            row.put("currentPrice", Math.round(curPrice));
            row.put("changeRate", Math.round(changeRate * 100.0) / 100.0);
            row.put("evalAmount", evalAmount);
            row.put("unrealizedPnl", unrealizedPnl);
            row.put("returnRate", Math.round(returnRate * 100.0) / 100.0);
            enrichedHoldings.add(row);
        }

        long totalAssets = cashBalance + stockEvalTotal;
        long totalPnl = totalAssets - initialCash;
        double totalReturnRate = initialCash > 0 ? ((double) totalPnl / initialCash) * 100.0 : 0.0;

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("initialCash", initialCash);
        summary.put("cashBalance", cashBalance);
        summary.put("stockEvalTotal", stockEvalTotal);
        summary.put("totalAssets", totalAssets);
        summary.put("totalPnl", totalPnl);
        summary.put("totalReturnRate", Math.round(totalReturnRate * 100.0) / 100.0);
        summary.put("realizedPnl", realizedPnl);
        summary.put("totalFees", account.get("totalFees") != null ? account.get("totalFees") : 0L);
        summary.put("unrealizedPnl", stockEvalTotal - stockCostTotal);
        summary.put("totalTrades", account.get("totalTrades"));
        summary.put("winTrades", account.get("winTrades"));
        summary.put("updatedAt", account.get("updatedAt"));

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("marketOpen", isMarketOpenNow());
        result.put("summary", summary);
        result.put("holdings", enrichedHoldings);
        result.put("trades", paperMapper.findRecentTrades(usrId, 30));
        result.put("logs", paperMapper.findRecentLogs(usrId, 15));
        return result;
    }

    /**
     * 가상 계좌 시드 추가 입금
     */
    @Transactional
    public Map<String, Object> depositSeed(long amount) {
        if (amount <= 0 || amount > 1_000_000_000L) {
            throw new IllegalArgumentException("시드 추가 금액은 1원 이상 10억 원 이하만 가능합니다.");
        }
        String usrId = getCurrentUsrId();
        ensureAccount(usrId);
        paperMapper.addSeed(usrId, amount);
        Map<String, Object> updated = paperMapper.findAccount(usrId);
        long newInitial = ((Number) updated.get("initialCash")).longValue();
        paperMapper.insertLog(
                usrId,
                String.format("가상 시드 %,d원이 추가 입금되었습니다. (누적 투자 원금 %,d원)", amount, newInitial),
                String.format("DEPOSIT (+%,d원)", amount)
        );
        return getDashboard();
    }

    /**
     * 1,000만 원 가상 계좌 초기화
     */
    @Transactional
    public Map<String, Object> resetAccount() {
        String usrId = getCurrentUsrId();
        ensureAccount(usrId);
        paperMapper.deleteAllHoldings(usrId);
        paperMapper.deleteAllTrades(usrId);
        paperMapper.deleteAllLogs(usrId);
        paperMapper.resetAccount(usrId, INITIAL_SEED);
        paperMapper.insertLog(usrId, "초기 자본 10,000,000원으로 AI 모의투자 계좌가 초기화되었습니다.", "RESET");
        return getDashboard();
    }

    /**
     * 장중 자동 AI 매매 스케줄 (평일 09:00 ~ 15:00 30분 간격 + 15:15 마감 전)
     */
    @Scheduled(cron = "0 0,30 9-14 * * MON-FRI")
    public void scheduledHalfHourTrading() {
        runScheduledWrapper("30분 정규 사이클");
    }

    @Scheduled(cron = "0 0,15 15 * * MON-FRI")
    public void scheduledCloseHourTrading() {
        runScheduledWrapper("15시대 마감 사이클");
    }

    /**
     * 1분 단위 실시간 손절(-3%) 감시 (익절은 상방 열어둠, Gemini 호출 0회)
     */
    @Scheduled(cron = "0 * 9-15 * * MON-FRI")
    @Transactional
    public void monitorRealtimeTakeProfitStopLoss() {
        if (!isMarketOpenNow()) return;
        String usrId = "bluetrio";
        List<Map<String, Object>> holdings = paperMapper.findHoldings(usrId);
        if (holdings == null || holdings.isEmpty()) return;

        List<String> autoActions = new ArrayList<>();
        for (Map<String, Object> h : holdings) {
            String code = String.valueOf(h.get("stockCode"));
            String name = String.valueOf(h.get("stockName"));
            int qty = ((Number) h.get("quantity")).intValue();
            double avg = ((Number) h.get("avgPrice")).doubleValue();
            if (qty <= 0 || avg <= 0) continue;

            double cur = fetchSafePrice(code, 0);
            if (cur <= 0) continue;

            Map<String, Object> ob = fetchSafeOrderBook(code);
            OrderBookFill simSell = simulateOrderBookFill(ob, false, qty, cur);
            double execSellPrice = simSell.avgPrice;
            int fillQty = simSell.filledQty > 0 ? simSell.filledQty : qty;

            double expectedNetPct = (((execSellPrice * (1.0 - SELL_FEE_TAX_RATE)) - avg) / avg) * 100.0;
            if (expectedNetPct <= AUTO_STOP_LOSS_PCT) {
                long realized = executeSell(usrId, code, name, fillQty, qty, avg, execSellPrice,
                        String.format("[1분 실시간 자동손절] 손절선 %.1f%% 이탈 (순수익률 %+.2f%% · %s)", AUTO_STOP_LOSS_PCT, expectedNetPct, simSell.summary));
                autoActions.add(String.format("자동손절 %s %d주 (%+,d원)", name, fillQty, realized));
            }
        }
        if (!autoActions.isEmpty()) {
            paperMapper.insertLog(usrId, "실시간 시세 감시 손절선(-3%) 이탈로 즉시 손절 청산되었습니다.", String.join(", ", autoActions));
        }
        kisVtsTradeService.monitorKisStopLoss();
    }

    /**
     * 화면에서 보유 종목 즉시 수동 매도 (실시간 매수호가 잔량 반영)
     */
    @Transactional
    public Map<String, Object> sellHoldingNow(String stockCode) {
        String usrId = getCurrentUsrId();
        Map<String, Object> existing = paperMapper.findHolding(usrId, stockCode);
        if (existing != null) {
            String name = String.valueOf(existing.get("stockName"));
            int qty = ((Number) existing.get("quantity")).intValue();
            double avg = ((Number) existing.get("avgPrice")).doubleValue();
            double cur = fetchSafePrice(stockCode, avg);
            if (qty > 0 && cur > 0) {
                Map<String, Object> ob = fetchSafeOrderBook(stockCode);
                OrderBookFill simSell = simulateOrderBookFill(ob, false, qty, cur);
                int fillQty = simSell.filledQty > 0 ? simSell.filledQty : qty;
                double execPrice = simSell.avgPrice;
                long realized = executeSell(usrId, stockCode, name, fillQty, qty, avg, execPrice,
                        String.format("사용자 수동 즉시 매도 요청 (%s)", simSell.summary));
                paperMapper.insertLog(usrId, String.format("%s(%s) 수동 즉시 매도 완료 (%s)", name, stockCode, simSell.summary),
                        String.format("수동매도 %s %d주 (%+,d원)", name, fillQty, realized));
            }
        }
        return getDashboard();
    }

    private long executeSell(String usrId, String code, String name, int sellQty, int heldQty, double avgPrice, double execPrice, String reason) {
        long rawProceed = Math.round(sellQty * execPrice);
        long sellFeeTax = Math.round(rawProceed * SELL_FEE_TAX_RATE);
        long netProceed = rawProceed - sellFeeTax;
        long costBasis = Math.round(sellQty * avgPrice);
        long realized = netProceed - costBasis;
        int isWin = realized > 0 ? 1 : 0;

        if (sellQty >= heldQty) {
            paperMapper.deleteHolding(usrId, code);
        } else {
            paperMapper.upsertHolding(usrId, code, name, heldQty - sellQty, avgPrice);
        }
        paperMapper.updateAccountOnTrade(usrId, netProceed, realized, sellFeeTax, isWin);
        paperMapper.insertTrade(usrId, code, name, "SELL", sellQty, execPrice, netProceed, sellFeeTax, realized, reason);
        return realized;
    }

    private void runScheduledWrapper(String slot) {
        if (!isMarketOpenNow()) {
            log.info("[AI Paper Trading] Market closed ({}). Skipping scheduled cycle.", slot);
            return;
        }
        log.info("[AI Paper Trading] Scheduled cycle started ({})", slot);
        try {
            runAiTradingCycle("bluetrio");
        } catch (Exception e) {
            log.error("[AI Paper Trading] Scheduled cycle ({}) error: {}", slot, e.getMessage());
        }
        try {
            kisVtsTradeService.runAutoTradeCycle(false);
        } catch (Exception e) {
            log.error("[KIS VTS Auto-Trade] Scheduled cycle ({}) error: {}", slot, e.getMessage());
        }
    }

    /**
     * 현재 로그인 사용자 기준 수동 즉시 AI 투자 실행 (09:00~15:20에만 실행)
     */
    public Map<String, Object> runManualCycle() {
        if (!isMarketOpenNow()) {
            Map<String, Object> res = getDashboard();
            res.put("blocked", true);
            res.put("marketStatusMessage", "정규장 투자 시간(평일 09:00~15:20)에만 AI 투자를 실행할 수 있습니다.");
            return res;
        }
        String usrId = getCurrentUsrId();
        runAiTradingCycle(usrId);
        return getDashboard();
    }

    @Transactional
    public void runAiTradingCycle(String usrId) {
        Map<String, Object> account = ensureAccount(usrId);
        long cashBalance = ((Number) account.get("cashBalance")).longValue();
        long initialCash = ((Number) account.get("initialCash")).longValue();
        List<Map<String, Object>> holdings = paperMapper.findHoldings(usrId);

        // 1. 보유 종목 현재가 조회
        StringBuilder holdingsText = new StringBuilder();
        Map<String, Double> livePrices = new HashMap<>();
        for (Map<String, Object> h : holdings) {
            String code = String.valueOf(h.get("stockCode"));
            String name = String.valueOf(h.get("stockName"));
            int qty = ((Number) h.get("quantity")).intValue();
            double avg = ((Number) h.get("avgPrice")).doubleValue();
            double cur = fetchSafePrice(code, avg);
            livePrices.put(code, cur);
            double pnlPct = avg > 0 ? ((cur - avg) / avg) * 100.0 : 0.0;
            holdingsText.append(String.format("- %s(%s): %d주, 평단 %.0f원, 현재가 %.0f원 (수익률 %.2f%%)\n",
                    name, code, qty, avg, cur, pnlPct));
        }
        if (holdingsText.length() == 0) holdingsText.append("보유 종목 없음\n");

        // 2. 시장 후보 종목 & 현재가 + 실시간 호가잔량 수집
        List<Map<String, Object>> candidates = paperMapper.findCandidateStocks();
        StringBuilder candidatesText = new StringBuilder();
        Map<String, String> codeToName = new HashMap<>();
        Map<String, Map<String, Object>> orderBooks = new HashMap<>();
        for (Map<String, Object> c : candidates) {
            String code = String.valueOf(c.get("stockCode"));
            String name = String.valueOf(c.get("stockName"));
            double price = fetchSafePrice(code, 0);
            if (price <= 0) continue;
            livePrices.put(code, price);
            codeToName.put(code, name);
            Map<String, Object> ob = fetchSafeOrderBook(code);
            orderBooks.put(code, ob);
            candidatesText.append(String.format("- %s(%s): 현재가 %.0f원, %s, 외국인순매수 %s, 기관순매수 %s\n",
                    name, code, price, formatOrderBookSummary(ob), c.get("foreignNetBuy"), c.get("institutionNetBuy")));
        }

        // 3. 시장 브리핑 & 업종 분위기 (급락·약세장 매수 차단 가드 계산)
        String latestInsight = insightMapper.findLatestByType(usrId, "GENERAL");
        Map<String, Object> breadth = null;
        try { breadth = adminMapper.getMarketBreadth(); } catch (Exception ignored) {}

        int risingCnt = breadth != null && breadth.get("rising_count") != null ? Integer.parseInt(String.valueOf(breadth.get("rising_count"))) : 0;
        int fallingCnt = breadth != null && breadth.get("falling_count") != null ? Integer.parseInt(String.valueOf(breadth.get("falling_count"))) : 0;
        int totalBreadth = risingCnt + fallingCnt;
        double risingRatio = totalBreadth > 0 ? (double) risingCnt / totalBreadth : 0.5;
        boolean blockNewBuys = totalBreadth > 0 && risingRatio < 0.25;

        String prompt = String.format(
            "너는 1,000만원 모의투자 계좌를 자율 운용하는 실전 AI 트레이더(단타·스윙 모두 가능)다.\n" +
            "현재 예수금: %,d원\n" +
            "[현재 보유 종목]\n%s\n" +
            "[시장 최신 브리핑]\n%s\n" +
            "[업종 등락 현황] %s (상승 업종 비율: %.1f%%, 약세장 매수차단 모드: %s)\n" +
            "[매수 후보 종목 (수급 상위)]\n%s\n\n" +
            "매매 규칙 및 비용:\n" +
            "1. 단타(수급 급등주 +2%%~+4%% 빠른 익절, -2%%~-3%% 칼손절)부터 스윙까지 시장 상황에 맞춰 네가 원하는 대로 자유롭게 판단해 매매하라.\n" +
            "2. [하락장·사이드카 방어 원칙] 장이 너무 안 좋거나(상승 업종 비율 30%% 미만, 급락/사이드카 우려) 악재가 클 때는 절대 무리하게 매수하지 말고, 관망(decisions: [])하거나 보유 종목을 손절/익절(SELL)해 현금을 지켜라.\n" +
            "3. 실제 증권 매매 수수료(매수 0.015%%) 및 매도 수수료+거래세(0.195%%)가 체결 시 자동 차감되므로 잦은 뇌동매매는 피하고 승률 높은 자리에 진입하라.\n" +
            "4. 전체 시드 대비 1종목 최대 비중은 30%%(약 300만원) 이하로 제한하고, 한 번에 최대 2건의 매매(BUY/SELL) 또는 관망(HOLD)을 결정하라.\n" +
            "5. 반드시 아래 순수 JSON 형식으로만 응답하라 (마크다운 코드블록 없이 JSON만 출력):\n" +
            "{\n" +
            "  \"marketSummary\": \"오늘 증시 판단 및 단타/스윙/방어 전략 2줄 요약\",\n" +
            "  \"decisions\": [\n" +
            "    {\"action\": \"BUY\", \"stockCode\": \"005930\", \"stockName\": \"삼성전자\", \"allocationPct\": 20, \"reason\": \"구체적 매수/단타 진입 사유\"}\n" +
            "  ]\n" +
            "}\n" +
            "관망할 경우 decisions를 빈 배열 [] 로 두고 marketSummary에 관망 이유를 적어라.",
            cashBalance,
            holdingsText.toString(),
            latestInsight != null ? latestInsight : "최근 브리핑 없음",
            breadth != null ? breadth.toString() : "정보 없음",
            risingRatio * 100.0,
            blockNewBuys ? "ON (신규 매수 금지, 매도/관망만 가능)" : "OFF",
            candidatesText.toString()
        );

        String aiRaw = geminiService.getCompletion(prompt, "AI_PAPER_TRADING", usrId);
        if (aiRaw == null || aiRaw.trim().isEmpty()) {
            paperMapper.insertLog(usrId, "AI 응답이 비어 있어 이번 사이클은 관망했습니다.", "HOLD (No Response)");
            return;
        }

        // JSON 추출
        String cleaned = aiRaw.replaceAll("```json", "").replaceAll("```", "").trim();
        int firstBrace = cleaned.indexOf('{');
        int lastBrace = cleaned.lastIndexOf('}');
        if (firstBrace < 0 || lastBrace <= firstBrace) {
            paperMapper.insertLog(usrId, "Gemini 서버 일시 지연으로 이번 사이클은 안전하게 관망했습니다.", "HOLD (서버 지연 관망)");
            return;
        }
        cleaned = cleaned.substring(firstBrace, lastBrace + 1);

        List<String> actionsTaken = new ArrayList<>();
        String marketSummary = "AI 시장 분석 완료";

        try {
            JsonNode root = objectMapper.readTree(cleaned);
            if (root.has("marketSummary")) {
                marketSummary = root.path("marketSummary").asText(marketSummary);
            }
            JsonNode decisions = root.path("decisions");
            if (decisions.isArray()) {
                for (JsonNode d : decisions) {
                    String action = d.path("action").asText("").toUpperCase();
                    String code = d.path("stockCode").asText("").trim();
                    String name = d.path("stockName").asText(codeToName.getOrDefault(code, code));
                    String reason = d.path("reason").asText("AI 전략 판단");
                    double allocPct = d.path("allocationPct").asDouble(15.0);
                    allocPct = Math.max(5.0, Math.min(30.0, allocPct));

                    if (code.isEmpty()) continue;
                    Double execPriceObj = livePrices.get(code);
                    double execPrice = execPriceObj != null ? execPriceObj : fetchSafePrice(code, 0);
                    if (execPrice <= 0) continue;

                    if ("BUY".equals(action)) {
                        if (blockNewBuys) {
                            log.info("[AI Paper Trading] Bear market guard blocked BUY for {} ({})", name, code);
                            continue;
                        }
                        Map<String, Object> accNow = paperMapper.findAccount(usrId);
                        long curCash = ((Number) accNow.get("cashBalance")).longValue();
                        long budget = Math.min(curCash, Math.round(initialCash * (allocPct / 100.0)));
                        Map<String, Object> ob = orderBooks.computeIfAbsent(code, this::fetchSafeOrderBook);
                        OrderBookFill simEst = simulateOrderBookFill(ob, true, Math.max(1, (int) Math.floor(budget / (execPrice * (1.0 + BUY_FEE_RATE)))), execPrice);
                        double effectiveAskPrice = simEst.avgPrice;
                        int targetQty = (int) Math.floor(budget / (effectiveAskPrice * (1.0 + BUY_FEE_RATE)));
                        OrderBookFill simBuy = simulateOrderBookFill(ob, true, targetQty, execPrice);
                        int qty = simBuy.filledQty;
                        if (qty <= 0) continue;

                        long rawCost = Math.round(qty * simBuy.avgPrice);
                        long buyFee = Math.round(rawCost * BUY_FEE_RATE);
                        long totalCost = rawCost + buyFee;
                        if (totalCost > curCash) continue;

                        Map<String, Object> existing = paperMapper.findHolding(usrId, code);
                        if (existing != null) {
                            int oldQty = ((Number) existing.get("quantity")).intValue();
                            double oldAvg = ((Number) existing.get("avgPrice")).doubleValue();
                            int newQty = oldQty + qty;
                            double newAvg = ((oldQty * oldAvg) + totalCost) / newQty;
                            paperMapper.upsertHolding(usrId, code, name, newQty, newAvg);
                        } else {
                            double effectiveAvg = (double) totalCost / qty;
                            paperMapper.upsertHolding(usrId, code, name, qty, effectiveAvg);
                        }

                        paperMapper.updateAccountOnTrade(usrId, -totalCost, 0, buyFee, 0);
                        paperMapper.insertTrade(usrId, code, name, "BUY", qty, simBuy.avgPrice, totalCost, buyFee, 0, reason + " [" + simBuy.summary + "]");
                        actionsTaken.add(String.format("매수 %s %d주 (%s · 수수료 %,d원)", name, qty, simBuy.summary, buyFee));
                    } else if ("SELL".equals(action)) {
                        Map<String, Object> existing = paperMapper.findHolding(usrId, code);
                        if (existing == null) continue;
                        int oldQty = ((Number) existing.get("quantity")).intValue();
                        double oldAvg = ((Number) existing.get("avgPrice")).doubleValue();
                        if (oldQty <= 0) continue;

                        Map<String, Object> ob = orderBooks.computeIfAbsent(code, this::fetchSafeOrderBook);
                        OrderBookFill simSell = simulateOrderBookFill(ob, false, oldQty, execPrice);
                        int sellQty = simSell.filledQty > 0 ? simSell.filledQty : oldQty;
                        long realized = executeSell(usrId, code, name, sellQty, oldQty, oldAvg, simSell.avgPrice, reason + " [" + simSell.summary + "]");
                        actionsTaken.add(String.format("매도 %s %d주 (%+,d원 · %s)", name, sellQty, realized, simSell.summary));
                    }
                }
            }
        } catch (Exception e) {
            log.error("[AI Paper Trading] JSON parse error: {} | raw={}", e.getMessage(), cleaned);
            marketSummary = "AI 분석 포맷 파싱 오류로 관망 처리되었습니다.";
        }

        String actionSummary = actionsTaken.isEmpty()
                ? (blockNewBuys ? "HOLD (약세장 매수차단 · 현금방어)" : "HOLD (관망)")
                : (blockNewBuys ? "[약세장 매수차단] " : "") + String.join(", ", actionsTaken);
        paperMapper.insertLog(usrId, marketSummary, actionSummary);
    }

    private double fetchSafePrice(String stockCode, double fallback) {
        try {
            StockPriceDto dto = kisStockService.fetchCurrentPrice(stockCode).block();
            if (dto != null && dto.getCurrentPrice() != null) {
                double p = Double.parseDouble(dto.getCurrentPrice().replace(",", ""));
                if (p > 0) return p;
            }
        } catch (Exception ignored) {}
        return fallback;
    }

    private Map<String, Object> fetchSafeOrderBook(String stockCode) {
        try {
            Map<String, Object> ob = kisStockService.fetchOrderBook(stockCode).block();
            if (ob != null) return ob;
        } catch (Exception ignored) {}
        return Collections.emptyMap();
    }

    @SuppressWarnings("unchecked")
    private String formatOrderBookSummary(Map<String, Object> ob) {
        if (ob == null || ob.isEmpty()) return "호가정보없음";
        List<Map<String, Long>> asks = (List<Map<String, Long>>) ob.get("asks");
        List<Map<String, Long>> bids = (List<Map<String, Long>>) ob.get("bids");
        String ask1 = (asks != null && !asks.isEmpty()) ? String.format("매도1호가 %,d원(%d주)", asks.get(0).get("price"), asks.get(0).get("qty")) : "매도호가없음";
        String bid1 = (bids != null && !bids.isEmpty()) ? String.format("매수1호가 %,d원(%d주)", bids.get(0).get("price"), bids.get(0).get("qty")) : "매수호가없음";
        return ask1 + " / " + bid1;
    }

    private static class OrderBookFill {
        final int filledQty;
        final double avgPrice;
        final String summary;
        OrderBookFill(int filledQty, double avgPrice, String summary) {
            this.filledQty = filledQty;
            this.avgPrice = avgPrice;
            this.summary = summary;
        }
    }

    /**
     * KIS 매도/매수 1~5호가 잔량을 순차 소진해 실제 가중평균 체결단가와 체결 수량을 산출
     */
    @SuppressWarnings("unchecked")
    private OrderBookFill simulateOrderBookFill(Map<String, Object> ob, boolean isBuy, int targetQty, double fallbackPrice) {
        if (targetQty <= 0) return new OrderBookFill(0, fallbackPrice, "수량 0");
        List<Map<String, Long>> levels = ob != null ? (List<Map<String, Long>>) ob.get(isBuy ? "asks" : "bids") : null;
        if (levels == null || levels.isEmpty()) {
            return new OrderBookFill(targetQty, fallbackPrice, String.format("현재가 체결 %,.0f원", fallbackPrice));
        }

        int remaining = targetQty;
        long totalValue = 0L;
        int totalFilled = 0;
        int usedLevels = 0;

        for (Map<String, Long> lvl : levels) {
            if (remaining <= 0) break;
            long lvlPrice = lvl.getOrDefault("price", 0L);
            long lvlQty = lvl.getOrDefault("qty", 0L);
            if (lvlPrice <= 0 || lvlQty <= 0) continue;

            int take = (int) Math.min(remaining, lvlQty);
            totalValue += (long) take * lvlPrice;
            totalFilled += take;
            remaining -= take;
            usedLevels++;
        }

        if (totalFilled <= 0) {
            return new OrderBookFill(targetQty, fallbackPrice, String.format("현재가 체결 %,.0f원", fallbackPrice));
        }
        double avgPrice = (double) totalValue / totalFilled;
        String sideLabel = isBuy ? "매도호가" : "매수호가";
        String note = totalFilled < targetQty
                ? String.format("%s 1~%d호가 부분체결 %d/%d주 평단 %,.0f원", sideLabel, usedLevels, totalFilled, targetQty, avgPrice)
                : String.format("%s 1~%d호가 잔량체결 평단 %,.0f원", sideLabel, usedLevels, avgPrice);
        return new OrderBookFill(totalFilled, avgPrice, note);
    }
}
