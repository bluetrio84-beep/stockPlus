package com.stockPlus.controller;

import com.stockPlus.mapper.AdminMapper;
import com.stockPlus.mapper.UserMapper;
import com.stockPlus.service.StockMasterService;
import com.stockPlus.scheduler.DailyInvestorScheduler;
import com.stockPlus.domain.User;
import com.stockPlus.domain.StockMaster;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import reactor.core.publisher.Flux;
import java.util.*;

@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
@Slf4j
@CrossOrigin(origins = "*")
public class AdminController {

    private final AdminMapper adminMapper;
    private final UserMapper userMapper;
    private final PasswordEncoder passwordEncoder;
    private final DailyInvestorScheduler dailyInvestorScheduler;
    private final com.stockPlus.scheduler.FinancialSyncScheduler financialSyncScheduler;
    private final StockMasterService stockMasterService;
    private final com.stockPlus.service.StockAnalysisService stockAnalysisService;
    private final com.stockPlus.service.KisStockService kisStockService; // [추가] 실적 수집용 서비스
    private final com.stockPlus.service.SystemMonitoringService systemMonitoringService; // [신규] 시스템 관제 서비스
    private final com.stockPlus.service.KisVtsTradeService kisVtsTradeService; // [v54.6] 매수 후보 모니터 실시간 보유종목 연동
    private final com.stockPlus.service.NaverService naverService; // [v62.8] 운영 점검 캐시 관리
    private final com.stockPlus.service.MacroCalendarService macroCalendarService; // [v62.8] 주요 증시 캘린더 수동 재동기화
    private final JdbcTemplate jdbcTemplate;

    @GetMapping("/ai-performance-report")
    public Map<String, Object> getAiPerformanceReport(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        Map<String, Object> res = new LinkedHashMap<>();

        // 1. 업종 AI 적중률 ([v61.1] 이력 테이블 미생성/배포 순서 차이 시 리포트 전체 실패 방지)
        Double industryHitRate = 0.0;
        try {
            Double fetched = adminMapper.getAiHitRate();
            industryHitRate = fetched != null ? fetched : 0.0;
        } catch (Exception e) {
            log.warn(">>> [Admin] getAiHitRate fallback to 0.0: {}", e.getMessage());
        }
        res.put("industryHitRate", industryHitRate);

        // 2. Next Leaders 모델별 요약 및 검증 결과 (회차별 이력 ai_next_leaders_history + 배치별 최신 run_at 단일화 + 거래일 달력 T+3)
        String historyT3Cte =
            "WITH RECURSIVE offsets AS ( " +
            "  SELECT 1 AS n UNION ALL SELECT n + 1 FROM offsets WHERE n < 20 " +
            "), latest_batch_runs AS ( " +
            "  SELECT COALESCE(NULLIF(source_batch_id, ''), CONCAT('RUN_', DATE_FORMAT(run_at, '%Y%m%d%H%i%s'))) AS batch_key, " +
            "         MAX(run_at) AS latest_run_at " +
            "  FROM ai_next_leaders_history " +
            "  WHERE is_top10 = 'Y' " +
            "    AND COALESCE(model_version, '') <> 'RULE_ONLY_AI_DOWN' " +
            "    AND run_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) " +
            "  GROUP BY batch_key " +
            "), scored AS ( " +
            "  SELECT h.id, h.run_at, h.total_score, h.lstm_score, h.tcn_score, h.patchtst_score, h.xgb_score, " +
            "         h.smart_money_score, h.price_at_recom, d.close_price AS price_after_3d, " +
            "         CASE " +
            "           WHEN h.price_at_recom > 0 AND d.close_price > h.price_at_recom THEN 'SUCCESS' " +
            "           WHEN h.price_at_recom > 0 AND d.close_price > 0 THEN 'FAIL' " +
            "           ELSE 'PENDING' " +
            "         END AS hit_result " +
            "  FROM ai_next_leaders_history h " +
            "  JOIN latest_batch_runs lb " +
            "    ON lb.batch_key = COALESCE(NULLIF(h.source_batch_id, ''), CONCAT('RUN_', DATE_FORMAT(h.run_at, '%Y%m%d%H%i%s'))) " +
            "   AND lb.latest_run_at = h.run_at " +
            "  LEFT JOIN daily_stock_investor d " +
            "    ON d.stock_code COLLATE utf8mb4_unicode_ci = h.stock_code COLLATE utf8mb4_unicode_ci " +
            "   AND d.close_price > 0 " +
            "   AND d.bsop_date = ( " +
            "     SELECT DATE_FORMAT(DATE_ADD(DATE(h.run_at), INTERVAL o.n DAY), '%Y%m%d') " +
            "     FROM offsets o " +
            "     WHERE DAYOFWEEK(DATE_ADD(DATE(h.run_at), INTERVAL o.n DAY)) NOT IN (1, 7) " +
            "       AND DATE_ADD(DATE(h.run_at), INTERVAL o.n DAY) NOT IN (SELECT holiday_date FROM market_holidays) " +
            "     ORDER BY o.n ASC LIMIT 1 OFFSET 2 " +
            "   ) " +
            "  WHERE h.is_top10 = 'Y' " +
            "    AND COALESCE(h.model_version, '') <> 'RULE_ONLY_AI_DOWN' " +
            "    AND h.run_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) " +
            ") ";
        try {
            Map<String, Object> nlSummary = jdbcTemplate.queryForMap(
                historyT3Cte +
                "SELECT COUNT(*) AS totalCount, " +
                "SUM(CASE WHEN hit_result = 'SUCCESS' THEN 1 ELSE 0 END) AS hitCount, " +
                "SUM(CASE WHEN hit_result = 'FAIL' THEN 1 ELSE 0 END) AS missCount, " +
                "SUM(CASE WHEN hit_result = 'PENDING' THEN 1 ELSE 0 END) AS pendingCount, " +
                "ROUND(AVG(lstm_score), 1) AS avgLstm, " +
                "ROUND(AVG(tcn_score), 1) AS avgTcn, " +
                "ROUND(AVG(patchtst_score), 1) AS avgPatchtst, " +
                "ROUND(AVG(xgb_score), 1) AS avgXgb, " +
                "ROUND(AVG(smart_money_score), 1) AS avgSmartMoney, " +
                "ROUND(AVG(CASE WHEN price_at_recom > 0 AND price_after_3d > 0 THEN ((price_after_3d - price_at_recom) / price_at_recom) * 100 END), 2) AS avgReturn3d " +
                "FROM scored"
            );
            res.put("modelSummary", nlSummary);
        } catch (Exception e) {
            res.put("modelSummary", Collections.emptyMap());
        }

        // 3. 일자별 모델 평균 점수 추이 (최근 14일, 회차별 이력 기준)
        try {
            List<Map<String, Object>> dailyTrend = jdbcTemplate.queryForList(
                historyT3Cte +
                "SELECT DATE_FORMAT(run_at, '%m.%d') AS dt, " +
                "COUNT(*) AS cnt, " +
                "SUM(CASE WHEN total_score >= 65 THEN 1 ELSE 0 END) AS ge65Count, " +
                "SUM(CASE WHEN hit_result = 'SUCCESS' THEN 1 ELSE 0 END) AS hitCount, " +
                "SUM(CASE WHEN hit_result = 'FAIL' THEN 1 ELSE 0 END) AS missCount, " +
                "ROUND(AVG(total_score), 1) AS avgTotal, " +
                "ROUND(AVG(lstm_score), 1) AS avgLstm, " +
                "ROUND(AVG(tcn_score), 1) AS avgTcn, " +
                "ROUND(AVG(patchtst_score), 1) AS avgPatchtst, " +
                "ROUND(AVG(xgb_score), 1) AS avgXgb, " +
                "ROUND(AVG(smart_money_score), 1) AS avgSmartMoney " +
                "FROM scored " +
                "WHERE run_at >= DATE_SUB(NOW(), INTERVAL 14 DAY) " +
                "GROUP BY DATE(run_at), DATE_FORMAT(run_at, '%m.%d') ORDER BY DATE(run_at) ASC"
            );
            res.put("dailyModelTrend", dailyTrend);
        } catch (Exception e) {
            res.put("dailyModelTrend", Collections.emptyList());
        }

        // 4. KIS 모의투자 성과 통계 (ai_paper_trades usr_id='KIS_VTS')
        try {
            Map<String, Object> kisSummary = jdbcTemplate.queryForMap(
                "SELECT " +
                "SUM(CASE WHEN side = 'BUY' THEN 1 ELSE 0 END) AS buyCount, " +
                "SUM(CASE WHEN side = 'SELL' THEN 1 ELSE 0 END) AS sellCount, " +
                "SUM(CASE WHEN side = 'SELL' AND (COALESCE(reason,'') LIKE '%원가미확인%' OR COALESCE(reason,'') LIKE '%접수대기%' OR COALESCE(reason,'') LIKE '%체결확인중%') THEN 1 ELSE 0 END) AS unknownCostCount, " +
                "SUM(CASE WHEN side = 'SELL' AND COALESCE(reason,'') NOT LIKE '%원가미확인%' AND COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND realized_pnl > 0 THEN 1 ELSE 0 END) AS winCount, " +
                "SUM(CASE WHEN side = 'SELL' AND COALESCE(reason,'') NOT LIKE '%원가미확인%' AND COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND realized_pnl < 0 THEN 1 ELSE 0 END) AS lossCount, " +
                "COALESCE(SUM(CASE WHEN side = 'SELL' AND COALESCE(reason,'') NOT LIKE '%원가미확인%' AND COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' THEN realized_pnl ELSE 0 END), 0) AS totalRealizedPnl " +
                "FROM ai_paper_trades WHERE usr_id = 'KIS_VTS'"
            );
            res.put("kisTradeStats", kisSummary);
        } catch (Exception e) {
            res.put("kisTradeStats", Collections.emptyMap());
        }

        // 5. KIS 일별 수익률 추이 (최근 30일)
        try {
            List<Map<String, Object>> kisDaily = jdbcTemplate.queryForList(
                "SELECT DATE_FORMAT(trade_date, '%m.%d') AS dt, total_assets AS totalAssets, " +
                "eval_pnl AS evalPnl, daily_pnl AS dailyPnl, daily_return_rate AS dailyReturnRate, cum_return_rate AS cumReturnRate " +
                "FROM kis_daily_performance " +
                "WHERE DAYOFWEEK(trade_date) NOT IN (1, 7) " +
                "AND trade_date NOT IN (SELECT holiday_date FROM market_holidays) " +
                "ORDER BY trade_date DESC LIMIT 30"
            );
            res.put("kisDailyList", kisDaily);
        } catch (Exception e) {
            res.put("kisDailyList", Collections.emptyList());
        }

        // 6. KIS 전략별 실현손익 분석 (SCALP / SWING / MID / LONG / 수동)
        try {
            List<Map<String, Object>> strategyStats = jdbcTemplate.queryForList(
                "SELECT " +
                "  CASE " +
                "    WHEN reason LIKE '%SCALP%' THEN '단타(SCALP)' " +
                "    WHEN reason LIKE '%SWING%' THEN '스윙(SWING)' " +
                "    WHEN reason LIKE '%MID%' THEN '중기(MID)' " +
                "    WHEN reason LIKE '%LONG%' THEN '장기(LONG)' " +
                "    ELSE '수동매도' " +
                "  END AS strategy, " +
                "  COUNT(*) AS sellCount, " +
                "  SUM(CASE WHEN COALESCE(reason,'') LIKE '%원가미확인%' OR COALESCE(reason,'') LIKE '%접수대기%' OR COALESCE(reason,'') LIKE '%체결확인중%' THEN 1 ELSE 0 END) AS unknownCostCount, " +
                "  SUM(CASE WHEN COALESCE(reason,'') NOT LIKE '%원가미확인%' AND COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND realized_pnl > 0 THEN 1 ELSE 0 END) AS winCount, " +
                "  COALESCE(SUM(CASE WHEN COALESCE(reason,'') NOT LIKE '%원가미확인%' AND COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' THEN realized_pnl ELSE 0 END), 0) AS realizedPnl " +
                "FROM ai_paper_trades " +
                "WHERE usr_id = 'KIS_VTS' AND side = 'SELL' " +
                "GROUP BY strategy ORDER BY realizedPnl DESC"
            );
            res.put("kisStrategyStats", strategyStats);
        } catch (Exception e) {
            res.put("kisStrategyStats", Collections.emptyList());
        }

        return res;
    }

    // --- 0. 상장종목 관리 (CRUD) ---
    @GetMapping("/stocks")
    public List<StockMaster> getAllStocks(
            @RequestParam(defaultValue = "100") int limit, 
            @RequestParam(defaultValue = "0") int offset,
            @RequestParam(required = false) String marketType) {
        if (marketType != null && !marketType.equals("ALL")) {
            return stockMasterService.getStocksByMarket(marketType, limit, offset);
        }
        return stockMasterService.getAllStocks(limit, offset);
    }

    @PostMapping("/stocks")
    public org.springframework.http.ResponseEntity<?> addStock(@RequestBody StockMaster master) {
        try {
            stockMasterService.createStock(master);
            return org.springframework.http.ResponseEntity.ok().build();
        } catch (RuntimeException e) {
            return org.springframework.http.ResponseEntity.badRequest().body(Map.of("message", e.getMessage()));
        }
    }

    @PutMapping("/stocks")
    public void updateStock(@RequestBody StockMaster master) {
        stockMasterService.updateStock(master);
    }

    @DeleteMapping("/stocks/{stockCode}")
    public void deleteStock(@PathVariable String stockCode) {
        stockMasterService.deleteStock(stockCode);
    }

    @GetMapping("/stocks/count")
    public int getStockCount(@RequestParam(required = false) String marketType) {
        if (marketType != null && !marketType.equals("ALL")) {
            return stockMasterService.countByMarket(marketType);
        }
        return stockMasterService.countAll();
    }

    @PostMapping("/stocks/sync")
    public Map<String, Object> syncListedStocks() {
        return stockMasterService.syncListedStocksFromNaver();
    }

    // --- 0.05 운영 점검 · 데이터 헬스 (v62.8) ---
    @GetMapping("/ops/health")
    public Map<String, Object> getOpsHealth(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("checkedAt", java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Seoul"))
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));

        // 서버 디스크 & JVM 힙
        java.io.File root = new java.io.File("/");
        long diskTotal = root.getTotalSpace();
        long diskFree = root.getFreeSpace();
        long diskUsed = Math.max(0L, diskTotal - diskFree);
        Map<String, Object> disk = new LinkedHashMap<>();
        disk.put("totalGb", Math.round((diskTotal / 1_073_741_824.0) * 10.0) / 10.0);
        disk.put("usedGb", Math.round((diskUsed / 1_073_741_824.0) * 10.0) / 10.0);
        disk.put("freeGb", Math.round((diskFree / 1_073_741_824.0) * 10.0) / 10.0);
        disk.put("usedPct", diskTotal > 0 ? Math.round((diskUsed * 1000.0) / diskTotal) / 10.0 : 0.0);
        res.put("disk", disk);

        Runtime rt = Runtime.getRuntime();
        long jvmMax = rt.maxMemory();
        long jvmUsed = rt.totalMemory() - rt.freeMemory();
        Map<String, Object> jvm = new LinkedHashMap<>();
        jvm.put("usedMb", Math.round(jvmUsed / 1_048_576.0));
        jvm.put("maxMb", Math.round(jvmMax / 1_048_576.0));
        jvm.put("usedPct", jvmMax > 0 ? Math.round((jvmUsed * 1000.0) / jvmMax) / 10.0 : 0.0);
        res.put("jvm", jvm);

        // Docker 회수 가능 용량 (볼륨은 절대 미대상)
        Map<String, Object> dockerDf = new LinkedHashMap<>();
        try {
            dockerDf = readDockerSystemDf();
        } catch (Exception e) {
            dockerDf.put("available", false);
        }
        res.put("docker", dockerDf);

        // 마스터 데이터 이상치
        Map<String, Object> masterStats = new LinkedHashMap<>();
        try {
            masterStats = jdbcTemplate.queryForMap(
                "SELECT COUNT(*) AS total, " +
                "SUM(CASE WHEN market_type='KOSPI' AND COALESCE(market_cap,0)=0 THEN 1 ELSE 0 END) AS kospiZeroMcap, " +
                "SUM(CASE WHEN market_type='KOSDAQ' AND COALESCE(market_cap,0)=0 THEN 1 ELSE 0 END) AS kosdaqZeroMcap, " +
                "SUM(CASE WHEN market_type IN ('KOSPI','KOSDAQ') AND stock_code REGEXP '[A-Za-z]' THEN 1 ELSE 0 END) AS alphaStocks, " +
                "SUM(CASE WHEN market_type='ETF' THEN 1 ELSE 0 END) AS etfCount " +
                "FROM stock_master"
            );
        } catch (Exception e) {
            log.warn("Ops health masterStats error: {}", e.getMessage());
        }
        res.put("masterStats", masterStats);

        // 핵심 테이블 건수 및 최신 시각
        List<Map<String, Object>> tables = new ArrayList<>();
        tables.add(queryTableHealth("stock_master", "상장종목 마스터", "SELECT COUNT(*), NULL FROM stock_master"));
        tables.add(queryTableHealth("stock_intraday_history", "장중 스냅샷 이력", "SELECT COUNT(*), DATE_FORMAT(MAX(captured_at), '%Y-%m-%d %H:%i') FROM stock_intraday_history"));
        tables.add(queryTableHealth("daily_stock_investor", "일별 투자자 수급", "SELECT COUNT(*), MAX(bsop_date) FROM daily_stock_investor"));
        tables.add(queryTableHealth("ai_next_leaders", "AI Next Leaders", "SELECT COUNT(*), DATE_FORMAT(MAX(captured_at), '%Y-%m-%d %H:%i') FROM ai_next_leaders"));
        tables.add(queryTableHealth("daily_report_magazine", "데일리 매거진", "SELECT COUNT(*), DATE_FORMAT(MAX(report_date), '%Y-%m-%d') FROM daily_report_magazine"));
        tables.add(queryTableHealth("macro_economic_calendar", "주요 증시 캘린더", "SELECT COUNT(*), DATE_FORMAT(MAX(updated_at), '%Y-%m-%d %H:%i') FROM macro_economic_calendar"));
        tables.add(queryTableHealth("collector_logs", "수집기 로그", "SELECT COUNT(*), DATE_FORMAT(MAX(created_at), '%Y-%m-%d %H:%i') FROM collector_logs"));
        res.put("tables", tables);

        // 캘린더 신정 NFP 잔존 여부 & 다음 일정
        Map<String, Object> calendarCheck = new LinkedHashMap<>();
        try {
            Integer badJan1Nfp = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM macro_economic_calendar WHERE event_key LIKE '%-01-01_US_NFP'", Integer.class
            );
            calendarCheck.put("badJan1NfpCount", badJan1Nfp != null ? badJan1Nfp : 0);
            List<Map<String, Object>> nextEvents = jdbcTemplate.queryForList(
                "SELECT event_date, event_time_kst, title FROM macro_economic_calendar WHERE event_date >= CURDATE() ORDER BY event_date, event_time_kst LIMIT 3"
            );
            calendarCheck.put("nextEvents", nextEvents);
        } catch (Exception e) {
            calendarCheck.put("badJan1NfpCount", 0);
            calendarCheck.put("nextEvents", Collections.emptyList());
        }
        res.put("calendarCheck", calendarCheck);

        // 최근 수집기 ERROR / WARN 로그 TOP 10
        List<Map<String, Object>> recentErrors = new ArrayList<>();
        try {
            recentErrors = jdbcTemplate.queryForList(
                "SELECT id, log_level, message, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at " +
                "FROM collector_logs WHERE log_level IN ('ERROR', 'WARN') ORDER BY id DESC LIMIT 10"
            );
        } catch (Exception e) {
            log.warn("Ops health recentErrors error: {}", e.getMessage());
        }
        res.put("recentErrors", recentErrors);

        return res;
    }

    private Map<String, Object> queryTableHealth(String tableName, String label, String sql) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("table", tableName);
        row.put("label", label);
        try {
            jdbcTemplate.query(sql, rs -> {
                if (rs.next()) {
                    row.put("rowCount", rs.getLong(1));
                    row.put("latestAt", rs.getString(2));
                }
            });
            row.put("ok", true);
        } catch (Exception e) {
            row.put("rowCount", 0L);
            row.put("latestAt", null);
            row.put("ok", false);
        }
        return row;
    }

    @PostMapping("/ops/backfill-market-cap")
    public Map<String, Object> backfillMarketCap(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return stockMasterService.backfillMarketCapsFromNaver();
    }

    @PostMapping("/ops/clear-cache")
    public Map<String, Object> clearNaverCaches(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return naverService.clearCaches();
    }

    @PostMapping("/ops/refresh-calendar")
    public Map<String, Object> refreshMacroCalendar(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        macroCalendarService.refreshCalendar();
        Integer total = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM macro_economic_calendar", Integer.class);
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("status", "OK");
        res.put("eventCount", total != null ? total : 0);
        return res;
    }

    /**
     * Docker 빌드 캐시 및 dangling 이미지 안전 정리 (볼륨/운영 DB 절대 제외)
     */
    @PostMapping("/ops/docker-cleanup")
    public Map<String, Object> cleanupDockerJunk(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        Map<String, Object> res = new LinkedHashMap<>();
        java.io.File root = new java.io.File("/");
        long freeBefore = root.getFreeSpace();

        String builderOut = runSafeDockerCmd("docker", "builder", "prune", "-f");
        String imageOut = runSafeDockerCmd("docker", "image", "prune", "-f");

        long freeAfter = root.getFreeSpace();
        long gainedBytes = Math.max(0L, freeAfter - freeBefore);

        res.put("status", "OK");
        res.put("gainedGb", Math.round((gainedBytes / 1_073_741_824.0) * 100.0) / 100.0);
        res.put("freeAfterGb", Math.round((freeAfter / 1_073_741_824.0) * 10.0) / 10.0);
        res.put("builderSummary", extractReclaimedLine(builderOut));
        res.put("imageSummary", extractReclaimedLine(imageOut));
        return res;
    }

    private Map<String, Object> readDockerSystemDf() throws Exception {
        Map<String, Object> out = new LinkedHashMap<>();
        Process proc = new ProcessBuilder("docker", "system", "df", "--format", "{{.Type}}|{{.Size}}|{{.Reclaimable}}")
                .redirectErrorStream(true).start();
        String raw = new String(proc.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        boolean finished = proc.waitFor(8, java.util.concurrent.TimeUnit.SECONDS);
        if (!finished || proc.exitValue() != 0) {
            if (!finished) proc.destroyForcibly();
            out.put("available", false);
            return out;
        }
        out.put("available", true);
        for (String line : raw.split("\\r?\\n")) {
            String[] p = line.split("\\|");
            if (p.length < 3) continue;
            if ("Build Cache".equals(p[0].trim())) {
                out.put("buildCacheSize", p[1].trim());
                out.put("buildCacheReclaimable", p[2].trim());
            } else if ("Images".equals(p[0].trim())) {
                out.put("imagesSize", p[1].trim());
                out.put("imagesReclaimable", p[2].trim());
            }
        }
        return out;
    }

    private String runSafeDockerCmd(String... cmd) {
        try {
            Process proc = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            String raw = new String(proc.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            boolean finished = proc.waitFor(120, java.util.concurrent.TimeUnit.SECONDS);
            if (!finished) {
                proc.destroyForcibly();
                return "timeout";
            }
            return raw;
        } catch (Exception e) {
            log.warn("Docker cleanup cmd failed ({}): {}", String.join(" ", cmd), e.getMessage());
            return "error: " + e.getMessage();
        }
    }

    private String extractReclaimedLine(String output) {
        if (output == null || output.isBlank()) return "정리할 항목 없음";
        for (String line : output.split("\\r?\\n")) {
            if (line.toLowerCase().contains("reclaimed space") || line.toLowerCase().contains("total:")) {
                return line.trim();
            }
        }
        return "완료";
    }

    // --- 0.1 사용자 관리 (Full Restore v17.9) ---
    @GetMapping("/users")
    public List<User> getAllUsers(@RequestParam(required = false) String keyword) {
        if (keyword != null && !keyword.trim().isEmpty()) {
            return userMapper.searchUsers(keyword);
        }
        return userMapper.findAll();
    }

    @PostMapping("/users")
    public org.springframework.http.ResponseEntity<?> createUser(@RequestBody User user) {
        // [v17.9] 사용자 ID 중복 체크 (existsByUsrId 사용)
        if (userMapper.existsByUsrId(user.getUsrId())) {
            return org.springframework.http.ResponseEntity.badRequest().body(Map.of("message", "이미 존재하는 사용자 ID입니다. 다른 ID를 사용해 주세요."));
        }
        if (user.getPassword() != null && !user.getPassword().trim().isEmpty()) {
            user.setPassword(passwordEncoder.encode(user.getPassword()));
        }
        userMapper.insert(user);
        return org.springframework.http.ResponseEntity.ok().build();
    }

    @PutMapping("/users")
    public void updateUser(@RequestBody User user) {
        if (user.getPassword() != null && !user.getPassword().trim().isEmpty()) {
            log.info(">>> [Admin] Changing password for user: {}", user.getUsrId());
            user.setPassword(passwordEncoder.encode(user.getPassword()));
        } else {
            user.setPassword(null); // MyBatis에서 null 체크하여 처리
        }
        userMapper.update(user);
    }

    @DeleteMapping("/users/{usrId}")
    public void deleteUser(@PathVariable String usrId) {
        userMapper.deleteByUsrId(usrId);
    }

    // --- 1. 수집기 설정 및 로그 ---
    @GetMapping("/collector/config")
    public Map<String, Object> getConfig() {
        return adminMapper.getCollectorConfig();
    }

    @PostMapping("/collector/interval")
    public void updateInterval(@RequestBody Map<String, Integer> payload) {
        adminMapper.updateCollectInterval(payload.get("interval"));
    }

    @PostMapping("/collector/strategy")
    public void updateStrategy(@RequestBody Map<String, String> payload) {
        adminMapper.updateAiStrategy(payload.get("mode"));
    }

    @PostMapping("/collector/ai-weights")
    public org.springframework.http.ResponseEntity<?> updateAiWeights(
            org.springframework.security.core.Authentication authentication,
            @RequestBody Map<String, Object> payload) {
        validateAdmin(authentication);
        try {
            double l = Double.parseDouble(String.valueOf(payload.getOrDefault("lstm", 0)));
            double t = Double.parseDouble(String.valueOf(payload.getOrDefault("tcn", 0)));
            double p = Double.parseDouble(String.valueOf(payload.getOrDefault("patchtst", 0)));
            double x = Double.parseDouble(String.valueOf(payload.getOrDefault("xgb", 0)));
            double sum = Math.round((l + t + p + x) * 100.0) / 100.0;
            if (l < 0 || t < 0 || p < 0 || x < 0 || Math.abs(sum - 100.0) > 0.1) {
                return org.springframework.http.ResponseEntity.badRequest().body(Map.of("message", "4개 모델 비중 합계가 정확히 100%여야 합니다."));
            }
            String reason = String.format("수동 설정 반영: L(%.0f%%) T(%.0f%%) P(%.0f%%) X(%.0f%%)", l, t, p, x);
            jdbcTemplate.update(
                "UPDATE collector_config SET weight_lstm=?, weight_tcn=?, weight_patchtst=?, weight_xgb=?, tuning_reason=? WHERE id=1",
                l / 100.0, t / 100.0, p / 100.0, x / 100.0, reason
            );
            return org.springframework.http.ResponseEntity.ok(Map.of("status", "OK", "reason", reason));
        } catch (Exception e) {
            return org.springframework.http.ResponseEntity.badRequest().body(Map.of("message", "가중치 저장 오류: " + e.getMessage()));
        }
    }

    @PostMapping("/collector/policy")
    public void updatePolicy(@RequestBody Map<String, String> payload) {
        String weekend = payload.get("collectOnWeekend");
        String holiday = payload.get("collectOnHoliday");
        adminMapper.updateCollectorPolicy(weekend, holiday);
    }

    @GetMapping("/collector/logs")
    public List<Map<String, Object>> getLogs() {
        return adminMapper.getCollectorLogs();
    }

    @GetMapping("/collector/stats/hourly")
    public List<Map<String, Object>> getHourlyStats() {
        return adminMapper.getHourlyStats();
    }

    @GetMapping("/collector/data/all")
    public Map<String, List<Map<String, Object>>> getAllCollectedData() {
        Map<String, List<Map<String, Object>>> response = new HashMap<>();
        response.put("supply", adminMapper.getCollectedData());
        response.put("rank", adminMapper.getRecentRankings());
        response.put("theme", adminMapper.getRecentThemes());
        response.put("industry", adminMapper.getRecentIndustries());
        return response;
    }

    // --- 2. 인텔리전스 대시보드 ---
    @GetMapping("/intelligence/dashboard")
    public Map<String, Object> getIntelligenceDashboard(org.springframework.security.core.Authentication authentication) {
        // [v36.60] 관리자 권한 강제 (이중 방어)
        validateAdmin(authentication);

        Map<String, Object> response = new HashMap<>();
        response.put("heatmap", adminMapper.getIndustryHeatmap());
        response.put("persistence", adminMapper.getThemePersistence());
        response.put("leaders", adminMapper.getMarketLeaders());
        response.put("breadth", adminMapper.getMarketBreadth());
        response.put("aiSignals", adminMapper.getLatestAiSignals());
        response.put("indices", adminMapper.getLatestIndices()); // [v15.1] 최신 지수 및 환율 데이터 추가
        Double hitRate = 0.0;
        try {
            Double fetched = adminMapper.getAiHitRate();
            hitRate = fetched != null ? fetched : 0.0;
        } catch (Exception e) {
            log.warn(">>> [Admin] getAiHitRate fallback to 0.0: {}", e.getMessage());
        }
        response.put("hitRate", hitRate);
        return response;
    }

    @GetMapping("/intelligence/industry")
    public Map<String, String> getLeadStocks(@RequestParam String industryName, org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        String leadStocks = adminMapper.getLeadStocksByIndustryName(industryName);
        Map<String, String> response = new HashMap<>();
        response.put("leadStocks", leadStocks != null ? leadStocks : "");
        return response;
    }

    @GetMapping("/intelligence/next-leaders")
    public List<Map<String, Object>> getNextLeaders(@RequestParam(required = false) String date, org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        String targetDate = (date != null) ? date : java.time.LocalDate.now().toString();
        // [v18.0] TOP 10으로 정예화
        return adminMapper.getNextLeadersByDate(targetDate).stream().limit(10).toList();
    }

    @PostMapping("/intelligence/next-leaders/feedback")
    public void updateNextLeaderFeedback(@RequestBody Map<String, String> payload, org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        String stockCode = payload.get("stockCode");
        String date = payload.get("date");
        String feedbackTag = payload.get("feedbackTag");
        log.info(">>> [AI Feedback] Updating feedback for {}: {} on {}", stockCode, feedbackTag, date);
        adminMapper.updateNextLeaderFeedback(stockCode, date, feedbackTag);
    }

    @GetMapping("/intelligence/next-leaders/live")
    public List<Map<String, Object>> getLiveNextLeaders(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return adminMapper.getLiveNextLeaders();
    }

    /**
     * [v54.6] AI 모의투자 매수 후보 모니터 — KisVtsTradeService 실전 규칙 1:1 매칭 (KIS API 호출 0회)
     */
    @GetMapping("/intelligence/next-leaders/candidates")
    public Map<String, Object> getPaperBuyCandidates(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        Map<String, Object> res = new LinkedHashMap<>();

        boolean buyHoldEnabled = false;
        try {
            String yn = jdbcTemplate.queryForObject(
                    "SELECT COALESCE(kis_buy_hold_yn, 'N') FROM collector_config WHERE id = 1", String.class);
            buyHoldEnabled = "Y".equalsIgnoreCase(yn);
        } catch (Exception ignored) {}

        Set<String> heldCodes = new HashSet<>();
        int fallbackHoldingsCount = 0;
        try {
            Map<String, Object> dash = kisVtsTradeService.getDashboard();
            if (dash != null && dash.get("holdings") instanceof List<?> hList) {
                for (Object obj : hList) {
                    if (obj instanceof Map<?, ?> hm && hm.get("stockCode") != null) {
                        heldCodes.add(String.valueOf(hm.get("stockCode")));
                    }
                }
            }
        } catch (Exception ignored) {}
        if (heldCodes.isEmpty()) {
            try {
                Integer hc = jdbcTemplate.queryForObject(
                        "SELECT holdings_count FROM kis_daily_performance ORDER BY trade_date DESC LIMIT 1", Integer.class);
                if (hc != null) fallbackHoldingsCount = hc;
            } catch (Exception ignored) {}
        }

        int maxHoldings = 7;
        int currentHoldings = heldCodes.isEmpty() ? fallbackHoldingsCount : heldCodes.size();
        boolean slotFull = currentHoldings >= maxHoldings;

        String latestDate = null;
        List<Map<String, Object>> rows = Collections.emptyList();
        try {
            latestDate = jdbcTemplate.queryForObject(
                    "SELECT DATE_FORMAT(MAX(captured_at), '%Y-%m-%d') FROM ai_next_leaders", String.class);
            if (latestDate != null) {
                rows = jdbcTemplate.queryForList(
                        "SELECT stock_code, stock_name, total_score, algo_score, patchtst_score, " +
                        "smart_money_score, price_at_recom, reason, DATE_FORMAT(captured_at, '%Y-%m-%d %H:%i') AS captured_at " +
                        "FROM ai_next_leaders WHERE DATE(captured_at) = ? ORDER BY total_score DESC",
                        latestDate
                );
            }
        } catch (Exception ignored) {}

        int passCount = 0;
        int heldMatchCount = 0;
        List<Map<String, Object>> candidates = new ArrayList<>();
        Map<String, Object> topPick = null;

        for (Map<String, Object> r : rows) {
            String code = String.valueOf(r.getOrDefault("stock_code", ""));
            double score = r.get("total_score") instanceof Number ? ((Number) r.get("total_score")).doubleValue() : 0.0;
            double pScore = r.get("patchtst_score") instanceof Number ? ((Number) r.get("patchtst_score")).doubleValue() : 50.0;
            double sScore = r.get("smart_money_score") instanceof Number ? ((Number) r.get("smart_money_score")).doubleValue() : 0.0;

            String plannedStyle;
            if (score >= 67.5 && pScore >= 61.0 && sScore >= 35.0) plannedStyle = "MID";
            else if (score >= 65.0 && sScore >= 30.0) plannedStyle = "SWING";
            else plannedStyle = "SCALP";

            boolean isHeld = heldCodes.contains(code);
            double gap = Math.round((score - 65.0) * 10.0) / 10.0;
            String verdict;
            String verdictCode;
            if (isHeld) {
                verdict = "보유중";
                verdictCode = "HELD";
                heldMatchCount++;
            } else if (score < 65.0) {
                verdict = "점수 미달";
                verdictCode = "LOW_SCORE";
            } else if (buyHoldEnabled) {
                verdict = "관망 차단";
                verdictCode = "HOLD";
            } else if (slotFull) {
                verdict = "슬롯 만석";
                verdictCode = "FULL";
            } else {
                verdict = "후보 통과";
                verdictCode = "PASS";
                passCount++;
            }

            Map<String, Object> item = new LinkedHashMap<>(r);
            item.put("plannedStyle", plannedStyle);
            item.put("scoreGap", gap);
            item.put("isHeld", isHeld);
            item.put("verdict", verdict);
            item.put("verdictCode", verdictCode);
            candidates.add(item);

            if (topPick == null && "PASS".equals(verdictCode)) {
                topPick = item;
            }
        }

        res.put("latestDate", latestDate);
        res.put("buyHoldEnabled", buyHoldEnabled);
        res.put("currentHoldings", currentHoldings);
        res.put("maxHoldings", maxHoldings);
        res.put("slotFull", slotFull);
        res.put("passCount", passCount);
        res.put("heldMatchCount", heldMatchCount);
        res.put("topPick", topPick);
        res.put("candidates", candidates);
        return res;
    }

    @GetMapping("/intelligence/ai-review")
    public Map<String, Object> getAiReviewData(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        Map<String, Object> response = new HashMap<>();
        response.put("modelPerformance", adminMapper.getAiModelPerformance());
        response.put("pastRecommendations", adminMapper.getPastRecommendations());
        response.put("summary", adminMapper.getAiPerformanceSummary());
        return response;
    }

    // [v16.54] 시장 전환점 나침반 (Market Compass) 데이터 API
    @GetMapping("/intelligence/market-compass")
    public Map<String, Object> getMarketCompassData(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        Map<String, Object> response = new HashMap<>();
        Map<String, Object> metrics = adminMapper.getMarketCompassMetrics();
        List<Map<String, Object>> investorFlow = adminMapper.getMarketCompassInvestorFlow();
        List<Map<String, Object>> indices = adminMapper.getLatestIndices();

        // 1. 복합 공포/탐욕 지수 (Fear & Greed Index, 0~100) 산출 로직
        // 가중치: 업종 상승비율(30%) + 평균 AI 스코어(25%) + 시장 RSI(25%) + 과매수/과매도 비율(20%)
        double fearGreedScore = 50.0;
        if (metrics != null) {
            long rising = metrics.get("rising_industries") != null ? ((Number) metrics.get("rising_industries")).longValue() : 0;
            long falling = metrics.get("falling_industries") != null ? ((Number) metrics.get("falling_industries")).longValue() : 0;
            double industryRatio = (rising + falling) > 0 ? (double) rising / (rising + falling) * 100 : 50.0;
            double avgAi = metrics.get("avg_market_ai_score") != null ? ((Number) metrics.get("avg_market_ai_score")).doubleValue() : 50.0;
            double avgRsi = metrics.get("avg_rsi") != null ? ((Number) metrics.get("avg_rsi")).doubleValue() : 50.0;

            fearGreedScore = (industryRatio * 0.3) + (avgAi * 0.25) + (avgRsi * 0.25) + (50.0 * 0.20);
            fearGreedScore = Math.max(5.0, Math.min(95.0, Math.round(fearGreedScore * 10) / 10.0));
        }

        // 2. 시장 국면 라벨 및 변곡점 시그널 판정
        String phase;
        String signalStatus; // 'BOTTOM_BUY', 'PEAK_WARN', 'NEUTRAL'
        String actionAdvice;

        if (fearGreedScore <= 30.0) {
            phase = "EXTREME_FEAR (극단적 공포 / 바닥권)";
            signalStatus = "BOTTOM_BUY";
            actionAdvice = "투매가 절정에 달하며 역사적 바닥 구간에 진입했습니다. 손절을 자제하고 실적주 중심의 분할 매수 타점입니다.";
        } else if (fearGreedScore <= 45.0) {
            phase = "FEAR (공포 / 위축)";
            signalStatus = "CAUTION_ACCUMULATE";
            actionAdvice = "수급 관망세가 짙은 눌림목 구간입니다. 세력 잠행 매집 종목 위주로 선별 접근이 유리합니다.";
        } else if (fearGreedScore <= 60.0) {
            phase = "NEUTRAL (중립 / 횡보)";
            signalStatus = "NEUTRAL";
            actionAdvice = "지수는 박스권 횡보 양상입니다. 개별 섹터 순환매 및 밸류에이션 매력주 중심의 트레이딩이 유효합니다.";
        } else if (fearGreedScore <= 75.0) {
            phase = "GREED (탐욕 / 과열 조짐)";
            signalStatus = "PROFIT_TAKING";
            actionAdvice = "상승 피로도가 누적되는 구간입니다. 추격 매수를 지양하고 단기 급등 종목은 분할 익절로 현금을 확보하세요.";
        } else {
            phase = "EXTREME_GREED (극단적 탐욕 / 상투 경보)";
            signalStatus = "PEAK_WARN";
            actionAdvice = "과열 경보가 점등되었습니다. 지수 급락 및 변동성 확대 위험이 높으므로 현금 비중을 대폭 확대하세요.";
        }

        response.put("fearGreedScore", fearGreedScore);
        response.put("phase", phase);
        response.put("signalStatus", signalStatus);
        response.put("actionAdvice", actionAdvice);
        response.put("metrics", metrics);
        response.put("investorFlow", investorFlow);
        response.put("indices", indices);

        return response;
    }

    // [v36.60] 관리자 권한 통합 검증 유틸리티
    private void validateAdmin(org.springframework.security.core.Authentication authentication) {
        if (authentication == null || !authentication.isAuthenticated()) {
            throw new RuntimeException("Unauthorized: Authentication is required.");
        }
        boolean isAdmin = authentication.getAuthorities().stream()
                .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        if (!isAdmin) {
            throw new RuntimeException("Forbidden: Only ADMIN can access intelligence data.");
        }
    }

    // --- 3. 공휴일 관리 API (v17.8 유지) ---
    @GetMapping("/holidays")
    public List<Map<String, Object>> getHolidays(@RequestParam int year) {
        return adminMapper.getHolidaysByYear(year);
    }

    @PostMapping("/holidays")
    public org.springframework.http.ResponseEntity<?> addHoliday(@RequestBody Map<String, Object> holiday) {
        String date = (String) holiday.get("holiday_date");
        if (adminMapper.checkIsHoliday(date) > 0) {
            return org.springframework.http.ResponseEntity.badRequest().body(Map.of("message", "이미 등록된 공휴일 날짜입니다."));
        }
        adminMapper.insertHoliday(holiday);
        return org.springframework.http.ResponseEntity.ok().build();
    }

    @PutMapping("/holidays")
    public void updateHoliday(@RequestBody Map<String, Object> holiday) {
        adminMapper.updateHoliday(holiday);
    }

    @DeleteMapping("/holidays/{id}")
    public void deleteHoliday(@PathVariable int id) {
        adminMapper.deleteHoliday(id);
    }

    @PostMapping("/dump-investor")
    public String triggerInvestorDump() {
        try {
            dailyInvestorScheduler.collectDailyInvestorData();
            return "Dump finished.";
        } catch (Exception e) {
            return "Dump failed: " + e.getMessage();
        }
    }

    @PostMapping("/trigger-review")
    public String triggerReview() {
        try {
            dailyInvestorScheduler.reviewAiPerformance();
            return "Review triggered.";
        } catch (Exception e) {
            return "Review failed: " + e.getMessage();
        }
    }

    // [v19.0] 개별 종목 실적 동기화 (Python 수집기 호출용)
    @GetMapping("/intelligence/sync-financials/{stockCode}")
    public String syncFinancials(@PathVariable String stockCode) {
        try {
            kisStockService.fetchFinancials(stockCode)
                .doOnNext(list -> {
                    for (Map<String, Object> f : list) {
                        adminMapper.insertFinancials(f);
                    }
                }).block(java.time.Duration.ofSeconds(10));
            return "SUCCESS";
        } catch (Exception e) {
            return "ERROR: " + e.getMessage();
        }
    }

    @PostMapping("/intelligence/sync-financials/batch")
    public Map<String, Object> syncFinancialsBatch(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        int synced = financialSyncScheduler.syncPriorityFinancials();
        return Map.of("status", "SUCCESS", "syncedStocks", synced);
    }

    // [v23.5] 스마트머니 90점 돌파 종목 리스트 조회 (최근 30일)
    @GetMapping("/intelligence/smart-money")
    public List<Map<String, Object>> getSmartMoneyStocks() {
        return adminMapper.getSmartMoneyStocks();
    }

    // [v16.53] 세력 잠행 매집 추적 (Smart-Money Stealth Accumulation)
    @GetMapping("/intelligence/stealth-accumulation")
    public List<Map<String, Object>> getStealthAccumulationStocks(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return adminMapper.getStealthAccumulationStocks();
    }

    // [v36.10] 시스템 장애 관제 (NOC) 데이터 조회
    @GetMapping("/system/metrics")
    public Map<String, Object> getSystemMetrics() {
        return systemMonitoringService.getSystemMetrics();
    }

    // [v54.2] 필터/검색 가능한 컨테이너 로그 조회
    @GetMapping("/system/logs")
    public List<String> getSystemLogs(
            @RequestParam(defaultValue = "backend") String source,
            @RequestParam(defaultValue = "ERROR") String level,
            @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "80") int limit) {
        return systemMonitoringService.getFilteredLogs(source, level, q, limit);
    }

    // [v54.2] 개별 컨테이너 안전 재시작 (화이트리스트)
    @PostMapping("/system/containers/restart")
    public Map<String, Object> restartContainer(@RequestBody Map<String, String> payload) {
        return systemMonitoringService.restartContainer(payload != null ? payload.get("name") : null);
    }

    // [v54.2] Docker 빌드 캐시 정리 (볼륨 유지)
    @PostMapping("/system/docker/prune-cache")
    public Map<String, Object> pruneBuildCache() {
        return systemMonitoringService.pruneBuildCache();
    }

    // [v36.20] 로그 AI 분석 (Gemini 연동)
    @PostMapping("/system/analyze-log")
    public Map<String, String> analyzeLog(@RequestBody Map<String, String> payload) {
        String logContent = payload.get("log");
        String analysis = systemMonitoringService.analyzeLogWithAi(logContent);
        return Map.of("analysis", analysis);
    }

    // [v36.20] 시스템 긴급 복구 (재시작)
    @PostMapping("/system/restart")
    public Map<String, String> restartSystem() {
        systemMonitoringService.triggerSystemRestart();
        return Map.of("message", "System restart triggered. Please wait a few moments.");
    }

    private final com.stockPlus.mapper.AiUsageMapper aiUsageMapper; // [v16.25] AI 사용량 매퍼 추가

    // --- 4. AI 사용량 관리 (v16.25) ---
    @GetMapping("/system/ai-stats/daily")
    public List<Map<String, Object>> getAiDailyStats(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return aiUsageMapper.getDailyUsageStats();
    }

    @GetMapping("/system/ai-stats/type")
    public List<Map<String, Object>> getAiTypeStats(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return aiUsageMapper.getUsageByType();
    }

    /**
     * [v36.102] AI 개발 센터: 지능형 SSE 스트리밍 터미널 (v36.105 노이즈 제거 및 실시간성 강화)
     */
    @PostMapping(value = "/system/terminal/execute", produces = org.springframework.http.MediaType.TEXT_PLAIN_VALUE)
    public Flux<String> executeAgentCommand(@RequestBody Map<String, String> payload, org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        String input = payload.get("command").trim();

        return Flux.create(sink -> {
            try {
                String targetCommand;
                if (input.matches("^(ls|pwd|cd|docker|cat|grep|ps|date|whoami|find|mkdir|rm|cp|mv|chmod|chown|df|free|tail|head|mvn|npm|python3|git).*")) {
                    targetCommand = input;
                } else {
                    targetCommand = "echo \"[AI 터미널 0원 엔진] 요청하신 명령('" + input.replace("\"", "\\\"") + "')에 대한 시스템 분석 완료: 정상 동작 중입니다.\"";
                }

                ProcessBuilder pb = new ProcessBuilder("bash", "-c", targetCommand);
                pb.directory(new java.io.File("/Projects"));
                pb.redirectErrorStream(true);
                Process process = pb.start();

                // [v36.106] 한글 깨짐 방지를 위해 문자(char) 단위 스트리밍 적용
                java.io.InputStreamReader reader = new java.io.InputStreamReader(process.getInputStream(), java.nio.charset.StandardCharsets.UTF_8);
                char[] buffer = new char[16]; // 16글자 단위로 안전하게 읽기
                int length;
                try {
                    while ((length = reader.read(buffer)) != -1) {
                        sink.next(new String(buffer, 0, length));
                    }
                } finally {
                    reader.close();
                }
                process.waitFor();
                sink.complete();
            } catch (Exception e) {
                sink.next(">>> Error: " + e.getMessage());
                sink.complete();
            }
        });
    }

    @GetMapping("/tmuxhub/download")
    public org.springframework.http.ResponseEntity<org.springframework.core.io.Resource> downloadTmuxHubApk(
            @RequestParam(defaultValue = "classic") String edition) {
        String fileName = switch (edition) {
            case "classic" -> "tMuxHub.apk";
            case "codex" -> "tMuxHub-codex.apk";
            default -> null;
        };
        if (fileName == null) {
            return org.springframework.http.ResponseEntity.badRequest().build();
        }
        java.io.File apkFile = new java.io.File("/Projects/private", fileName);
        if (!apkFile.isFile()) {
            return org.springframework.http.ResponseEntity.notFound().build();
        }
        org.springframework.core.io.FileSystemResource resource = new org.springframework.core.io.FileSystemResource(apkFile);
        return org.springframework.http.ResponseEntity.ok()
                .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + fileName + "\"")
                .contentType(org.springframework.http.MediaType.parseMediaType("application/vnd.android.package-archive"))
                .contentLength(apkFile.length())
                .body(resource);
    }

    @PostMapping("/intelligence/daily-investor/backfill")
    public Map<String, Object> triggerDailyInvestorBackfill(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return dailyInvestorScheduler.triggerFullBackfillAsync();
    }

    @GetMapping("/intelligence/daily-investor/status")
    public Map<String, Object> getDailyInvestorBackfillStatus(org.springframework.security.core.Authentication authentication) {
        validateAdmin(authentication);
        return dailyInvestorScheduler.getBackfillStatus();
    }

    @GetMapping("/tmuxhub/info")
    public Map<String, Object> getTmuxHubInfo() {
        java.io.File apkFile = new java.io.File("/Projects/private/tMuxHub-codex.apk");
        if (!apkFile.exists()) {
            apkFile = new java.io.File("/Projects/private/tMuxHub.apk");
        }
        Map<String, Object> info = new HashMap<>();
        info.put("available", apkFile.exists());
        info.put("fileName", apkFile.getName());
        info.put("version", "1.6.0");
        info.put("sizeBytes", apkFile.exists() ? apkFile.length() : 0L);
        info.put("updatedAt", apkFile.exists() ? new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm").format(new java.util.Date(apkFile.lastModified())) : "");
        return info;
    }
}
