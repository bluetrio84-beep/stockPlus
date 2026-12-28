package com.stockPlus.scheduler;

import com.stockPlus.domain.InvestorDto;
import com.stockPlus.domain.ShortSellingDto;
import com.stockPlus.domain.StockChartDto;
import com.stockPlus.mapper.DailyInvestorMapper;
import com.stockPlus.mapper.ShortSellingMapper;
import com.stockPlus.mapper.WatchlistMapper;
import com.stockPlus.service.KisStockService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;

/**
 * [v55.1] 전 종목(stock_intraday_history 최근 30일 유니버스 + 관심종목, 약 1,785종목) 확정 수급/공매도 수집기
 * - 평일 20:15 (애프터마켓 20:10 종료 후) 전체 유니버스 확정 수급 + 공매도 수집
 * - 연도 경계 버그(1월 초 전년도 12월 -> 차년도 저장) 수정
 * - 종목별 개별 예외 격리로 공매도 미지원 종목도 외인/기관 수급 정상 저장
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class DailyInvestorScheduler {

    private final KisStockService kisStockService;
    private final WatchlistMapper watchlistMapper;
    private final DailyInvestorMapper dailyInvestorMapper;
    private final ShortSellingMapper shortSellingMapper;
    private final com.stockPlus.mapper.AdminMapper adminMapper;
    private final JdbcTemplate jdbcTemplate;

    private final AtomicBoolean isCollecting = new AtomicBoolean(false);
    private final AtomicInteger progressDone = new AtomicInteger(0);
    private final AtomicInteger progressTotal = new AtomicInteger(0);
    private final AtomicInteger savedRows = new AtomicInteger(0);
    private volatile String lastStatus = "IDLE";
    private volatile String lastStartedAt = "";
    private volatile String lastFinishedAt = "";

    /**
     * 서버 시작 시 덤프 실행 (빠른 기동 유지를 위해 관심종목만 경량 동기화, 개장일 한정)
     */
    @jakarta.annotation.PostConstruct
    public void init() {
        log.info(">>> [INIT] Starting Lightweight Watchlist Investor Sync...");
        new Thread(() -> {
            try {
                Thread.sleep(10000);
                collectDailyInvestorDataInternal(true, false, false);
            } catch (Exception e) {
                log.error(">>> [INIT] Aggregation failed", e);
            }
        }).start();
    }

    /**
     * 평일 오후 20:15 실행 (애프터마켓 20:10 종료 후 전 종목 확정 수급 수집)
     */
    @Scheduled(cron = "0 15 20 * * MON-FRI", zone = "Asia/Seoul")
    public void collectDailyInvestorData() {
        collectDailyInvestorDataInternal(false, true, false);
    }

    /**
     * 수동/백필 트리거 (휴장일 무시 옵션 지원, 비동기 실행)
     */
    public Map<String, Object> triggerFullBackfillAsync() {
        if (isCollecting.get()) {
            return getBackfillStatus();
        }
        new Thread(() -> {
            try {
                collectDailyInvestorDataInternal(false, true, true);
            } catch (Exception e) {
                log.error(">>> [Backfill] Failed", e);
                lastStatus = "ERROR: " + e.getMessage();
            }
        }, "daily-investor-backfill").start();
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("status", "STARTED");
        res.put("message", "전 종목 수급 백필이 백그라운드에서 시작되었습니다.");
        return res;
    }

    public Map<String, Object> getBackfillStatus() {
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("running", isCollecting.get());
        res.put("status", lastStatus);
        res.put("done", progressDone.get());
        res.put("total", progressTotal.get());
        res.put("savedRows", savedRows.get());
        res.put("startedAt", lastStartedAt);
        res.put("finishedAt", lastFinishedAt);
        return res;
    }

    private List<String> resolveTargetStockCodes(boolean fullUniverse) {
        if (!fullUniverse) {
            return watchlistMapper.findAllGlobal().stream()
                    .map(w -> w.getStockCode())
                    .distinct()
                    .collect(Collectors.toList());
        }
        try {
            return jdbcTemplate.queryForList(
                "SELECT stock_code FROM (" +
                "  SELECT DISTINCT stock_code COLLATE utf8mb4_unicode_ci AS stock_code FROM stock_intraday_history " +
                "  WHERE captured_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) " +
                "  UNION " +
                "  SELECT DISTINCT stock_code COLLATE utf8mb4_unicode_ci AS stock_code FROM watchlist " +
                "  UNION " +
                "  SELECT DISTINCT stock_code COLLATE utf8mb4_unicode_ci AS stock_code FROM daily_stock_investor " +
                "  WHERE bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 30 DAY), '%Y%m%d')" +
                ") u ORDER BY stock_code",
                String.class
            );
        } catch (Exception e) {
            log.warn(">>> [DailyInvestor] Failed to load full universe, fallback to watchlist: {}", e.getMessage());
            return watchlistMapper.findAllGlobal().stream()
                    .map(w -> w.getStockCode())
                    .distinct()
                    .collect(Collectors.toList());
        }
    }

    private String resolveDateKey(String mmdd, LocalDate today) {
        if (mmdd == null || mmdd.length() < 5) return null;
        String clean = mmdd.replace(".", "-").replace("/", "-");
        String[] parts = clean.split("-");
        if (parts.length != 2) return null;
        int mm = Integer.parseInt(parts[0]);
        int dd = Integer.parseInt(parts[1]);
        int year = (mm > today.getMonthValue() + 1) ? today.getYear() - 1 : today.getYear();
        return String.format("%04d-%02d-%02d", year, mm, dd);
    }

    private void collectDailyInvestorDataInternal(boolean isInit, boolean fullUniverse, boolean ignoreHoliday) {
        if (!ignoreHoliday && !isMarketOpen()) {
            return;
        }
        if (!isCollecting.compareAndSet(false, true)) {
            log.info(">>> [DailyInvestor] Already running, skipping duplicate trigger.");
            return;
        }

        String label = ignoreHoliday ? "Backfill" : (isInit ? "INIT" : "Batch");
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        lastStartedAt = java.time.LocalDateTime.now(ZoneId.of("Asia/Seoul")).toString();
        lastFinishedAt = "";
        progressDone.set(0);
        savedRows.set(0);
        lastStatus = "RUNNING";

        try {
            List<String> stockCodes = resolveTargetStockCodes(fullUniverse);
            progressTotal.set(stockCodes.size());
            log.info(">>> [{}] Starting High-Precision Data Collection (fullUniverse={}, stocks={})...", label, fullUniverse, stockCodes.size());

            for (String code : stockCodes) {
                try {
                    Mono<InvestorDto> invMono = kisStockService.fetchInvestors(code, "J")
                            .onErrorResume(e -> Mono.empty())
                            .defaultIfEmpty(new InvestorDto());
                    Mono<List<StockChartDto>> chartMono = kisStockService.fetchUnifiedChart(code, "J", "1D")
                            .onErrorResume(e -> Mono.just(Collections.emptyList()))
                            .defaultIfEmpty(Collections.emptyList());
                    Mono<ShortSellingDto> shortMono = kisStockService.fetchShortSelling(code)
                            .onErrorResume(e -> Mono.empty())
                            .defaultIfEmpty(new ShortSellingDto());

                    Mono.zip(invMono, chartMono, shortMono).subscribe(tuple -> {
                        List<InvestorDto.InvestorItem> investors = tuple.getT1().getItems();
                        List<StockChartDto> charts = tuple.getT2();
                        ShortSellingDto shortSelling = tuple.getT3();

                        // 공매도 데이터 저장 (미지원 종목은 무시)
                        if (shortSelling != null && shortSelling.getItems() != null) {
                            for (ShortSellingDto.ShortSellingItem item : shortSelling.getItems()) {
                                try {
                                    Map<String, Object> sp = new HashMap<>();
                                    String rawDate = item.getDate();
                                    String formattedDate = rawDate.substring(0, 4) + "-" + rawDate.substring(4, 6) + "-" + rawDate.substring(6, 8);
                                    sp.put("stockCode", code);
                                    sp.put("bsopDate", formattedDate);
                                    sp.put("shortCntgQty", Long.parseLong(item.getShortCntgQty()));
                                    sp.put("shortRatio", Double.parseDouble(item.getShortRatio()));
                                    sp.put("shortAmtRatio", Double.parseDouble(item.getShortAmtRatio()));
                                    sp.put("shortCntgAmt", Long.parseLong(item.getShortCntgAmt()));
                                    sp.put("totalShortCntgQty", Long.parseLong(item.getTotalShortCntgQty()));
                                    sp.put("totalShortRatio", Double.parseDouble(item.getTotalShortRatio()));
                                    sp.put("totalShortAmtRatio", Double.parseDouble(item.getTotalShortAmtRatio()));
                                    sp.put("totalShortAmt", Long.parseLong(item.getTotalShortAmt()));
                                    sp.put("avgShortPrice", Double.parseDouble(item.getAvgShortPrice()));
                                    sp.put("shortBalance", Long.parseLong(item.getTotalShortCntgQty()));
                                    shortSellingMapper.insertOrUpdateShortSelling(sp);
                                } catch (Exception ignored) {
                                }
                            }
                        }

                        if (investors == null || charts == null || charts.isEmpty()) return;

                        Map<String, StockChartDto> chartMap = charts.stream()
                                .collect(Collectors.toMap(StockChartDto::getDate, c -> c, (a, b) -> a));

                        int count = 0;
                        for (InvestorDto.InvestorItem inv : investors) {
                            try {
                                String dateKey = resolveDateKey(inv.getDate(), today);
                                if (dateKey != null && chartMap.containsKey(dateKey)) {
                                    saveMergedData(code, dateKey.replace("-", ""), inv, chartMap.get(dateKey));
                                    count++;
                                }
                            } catch (Exception ignored) {
                            }
                        }
                        if (count > 0) {
                            savedRows.addAndGet(count);
                            if (progressDone.get() % 100 == 0 || !fullUniverse) {
                                log.info(">>> [{}] MERGE SUCCESS for {}: {} records (totalSaved={})", label, code, count, savedRows.get());
                            }
                        }
                    });

                    int done = progressDone.incrementAndGet();
                    if (fullUniverse && done % 200 == 0) {
                        log.info(">>> [{}] Progress: {}/{} stocks (savedRows={})", label, done, stockCodes.size(), savedRows.get());
                    }
                    Thread.sleep(fullUniverse ? 320 : 300); // KIS API TPS 보호
                } catch (Exception e) {
                    progressDone.incrementAndGet();
                    log.error(">>> [{}] Error merging stock {}: {}", label, code, e.getMessage());
                }
            }
            lastStatus = "COMPLETED";
            lastFinishedAt = java.time.LocalDateTime.now(ZoneId.of("Asia/Seoul")).toString();
            log.info(">>> [{}] Completed! stocks={}, savedRows={}", label, stockCodes.size(), savedRows.get());
        } finally {
            isCollecting.set(false);
        }
    }

    private void saveMergedData(String stockCode, String date, InvestorDto.InvestorItem inv, StockChartDto chart) {
        try {
            Map<String, Object> p = new HashMap<>();
            p.put("stockCode", stockCode);
            p.put("bsopDate", date);
            
            // 수급 데이터 (inv)
            p.put("individualNetBuy", Long.parseLong(inv.getRetailNet().replace(",", "")));
            p.put("foreignNetBuy", Long.parseLong(inv.getForeignNet().replace(",", "")));
            p.put("institutionNetBuy", Long.parseLong(inv.getInstitutionNet().replace(",", "")));
            
            // 일봉 데이터 (chart) - 더 정확한 종가와 거래량 사용
            p.put("closePrice", Double.parseDouble(chart.getClose().replace(",", "")));
            p.put("volume", Long.parseLong(chart.getVolume().replace(",", "")));

            dailyInvestorMapper.insertOrUpdateDailyInvestor(p);
        } catch (Exception e) {
            // 파싱 에러 등 무시
        }
    }

    @Scheduled(cron = "0 50 20 * * MON-FRI", zone = "Asia/Seoul")
    public void reviewAiPerformance() {
        log.info(">>> [Review] Starting AI Performance T+3 Confirmed-Close Verification (20:50)...");
        List<Map<String, Object>> pendingList = dailyInvestorMapper.getPendingReviewLeaders();
        if (pendingList == null || pendingList.isEmpty()) {
            log.info(">>> [Review] No pending T+3 AI recommendations to verify.");
            return;
        }

        int verified = 0;
        for (Map<String, Object> item : pendingList) {
            try {
                Long id = ((Number) item.get("id")).longValue();
                String code = String.valueOf(item.get("stockCode"));
                String targetDate = String.valueOf(item.get("targetDate"));
                Double priceAtRecom = ((Number) item.get("priceAtRecom")).doubleValue();
                Double t3Close = ((Number) item.get("t3Close")).doubleValue();

                if (priceAtRecom > 0 && t3Close > 0) {
                    String result = (t3Close > priceAtRecom) ? "SUCCESS" : "FAIL";
                    dailyInvestorMapper.updateLeaderHitResult(id, result, t3Close);
                    verified++;
                    log.info(">>> [Review] Stock {} (T+3={}): Recom={}, Close={}, Result={}",
                            code, targetDate, priceAtRecom, t3Close, result);
                }
            } catch (Exception e) {
                log.error(">>> [Review] Error verifying stock: {}", e.getMessage());
            }
        }
        log.info(">>> [Review] Completed T+3 verification: {}/{} updated.", verified, pendingList.size());
    }

    /**
     * 휴장일 여부를 확인합니다. (주말 및 2026년 지정된 공휴일)
     */
    private boolean isMarketOpen() {
        java.time.LocalDate today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        java.time.DayOfWeek dayOfWeek = today.getDayOfWeek();

        // 1. 주말 체크
        if (dayOfWeek == java.time.DayOfWeek.SATURDAY || dayOfWeek == java.time.DayOfWeek.SUNDAY) {
            return false;
        }

        // 2. DB 공휴일 체크 (v17.8)
        String todayStr = today.toString();
        int holidayCount = adminMapper.checkIsHoliday(todayStr);
        if (holidayCount > 0) {
            log.info(">>> [Batch] Market Closed Today: Holiday (DB Identified: {})", todayStr);
            return false;
        }
        
        return true;
    }
}
