package com.stockPlus.controller;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import java.util.stream.Collectors;

/**
 * [v56.0] 전 종목 확정 수급(daily_stock_investor 21.7만건+) · 공매도 기반 고속 분석 API
 * 1) 종목별 수급·공매도 누적 타임라인 (/investor-timeline)
 * 2) 최근 N거래일 시장 체온계 / 수급 캘린더 (/market-breadth)
 * 3) 1,759종목 실시간 조건검색 스크리너 (/screener)
 */
@RestController
@RequestMapping("/api/admin/intelligence")
@RequiredArgsConstructor
@Slf4j
@CrossOrigin(origins = "*")
public class StockAnalyticsController {

    private final JdbcTemplate jdbcTemplate;

    // 스크리너 캐시 (5분 또는 최신 영업일 변경 시 갱신)
    private volatile long screenerCacheAtMs = 0L;
    private volatile String screenerAsOfDate = "";
    private volatile List<Map<String, Object>> screenerCache = Collections.emptyList();
    private static final long SCREENER_CACHE_TTL_MS = 300_000L;

    // 장중 시세 오버레이 캐시 (30초)
    private volatile long liveOverlayCacheAtMs = 0L;
    private volatile String liveOverlayMaxAt = "";
    private volatile Map<String, Map<String, Object>> liveOverlayCache = Collections.emptyMap();
    private static final long LIVE_OVERLAY_TTL_MS = 30_000L;

    // [v62.15] 퀀트 수급 LAB 5개 탭 응답 캐시 (5분 또는 최신 영업일 변경 시 자동 무효화)
    private volatile String quantLabCacheDate = "";
    private final java.util.concurrent.ConcurrentHashMap<String, Map.Entry<Long, Map<String, Object>>> quantLabCache = new java.util.concurrent.ConcurrentHashMap<>();

    private Map<String, Object> withQuantLabCache(String key, java.util.function.Supplier<Map<String, Object>> loader) {
        String latestDate = "";
        try {
            String d = jdbcTemplate.queryForObject("SELECT MAX(bsop_date) FROM daily_stock_investor", String.class);
            latestDate = d != null ? d : "";
        } catch (Exception ignored) {}
        if (!latestDate.equals(quantLabCacheDate)) {
            quantLabCache.clear();
            quantLabCacheDate = latestDate;
        }
        long now = System.currentTimeMillis();
        Map.Entry<Long, Map<String, Object>> hit = quantLabCache.get(key);
        if (hit != null && (now - hit.getKey()) < SCREENER_CACHE_TTL_MS) {
            return hit.getValue();
        }
        Map<String, Object> computed = loader.get();
        if (computed != null) {
            if (quantLabCache.size() > 80) quantLabCache.clear();
            quantLabCache.put(key, Map.entry(now, computed));
        }
        return computed;
    }

    private void validateAdmin(Authentication authentication) {
        if (authentication == null || authentication.getAuthorities().stream()
                .noneMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()))) {
            throw new AccessDeniedException("관리자 권한이 필요합니다.");
        }
    }

    /**
     * 0) 종목명/코드 자동완성 검색 (확정 수급 보유 종목 기준 상위 10개)
     */
    @GetMapping("/stock-search")
    public List<Map<String, Object>> searchStocksForTimeline(
            Authentication authentication,
            @RequestParam(defaultValue = "") String q) {
        validateAdmin(authentication);
        String kw = q == null ? "" : q.trim();
        if (kw.isEmpty()) return Collections.emptyList();
        String like = "%" + kw + "%";
        return jdbcTemplate.queryForList(
                "SELECT m.stock_code AS stockCode, m.stock_name AS stockName " +
                "FROM stock_master m " +
                "WHERE (m.stock_name LIKE ? OR m.stock_code LIKE ?) " +
                "  AND EXISTS (SELECT 1 FROM daily_stock_investor d WHERE d.stock_code = m.stock_code LIMIT 1) " +
                "ORDER BY CASE WHEN m.stock_name = ? THEN 0 WHEN m.stock_name LIKE ? THEN 1 ELSE 2 END, m.stock_name ASC " +
                "LIMIT 10",
                like, like, kw, kw + "%");
    }

    /**
     * 1) 종목별 수급·공매도 누적 타임라인 (종목코드 + 종목명 모두 지원)
     */
    @GetMapping("/investor-timeline")
    public Map<String, Object> getInvestorTimeline(
            Authentication authentication,
            @RequestParam(defaultValue = "005930") String code,
            @RequestParam(defaultValue = "60") int days) {
        validateAdmin(authentication);
        String rawQuery = code == null ? "" : code.trim();
        String cleanCode = rawQuery.replaceAll("[^0-9A-Za-z]", "");
        int limitDays = Math.max(10, Math.min(180, days));

        // 종목명이 입력된 경우 stock_master에서 종목코드로 자동 변환
        String stockName = cleanCode;
        if (!rawQuery.matches("^[0-9A-Za-z]{6}$") && !rawQuery.isEmpty()) {
            try {
                List<Map<String, Object>> matched = jdbcTemplate.queryForList(
                        "SELECT stock_code, stock_name FROM stock_master " +
                        "WHERE stock_name = ? OR stock_name LIKE ? " +
                        "ORDER BY CASE WHEN stock_name = ? THEN 0 WHEN stock_name LIKE ? THEN 1 ELSE 2 END, stock_name ASC LIMIT 1",
                        rawQuery, "%" + rawQuery + "%", rawQuery, rawQuery + "%");
                if (!matched.isEmpty()) {
                    cleanCode = String.valueOf(matched.get(0).get("stock_code"));
                    stockName = String.valueOf(matched.get(0).get("stock_name"));
                }
            } catch (Exception ignored) {}
        } else {
            try {
                List<String> names = jdbcTemplate.queryForList(
                        "SELECT stock_name FROM stock_master WHERE stock_code = ? LIMIT 1", String.class, cleanCode);
                if (!names.isEmpty() && names.get(0) != null) stockName = names.get(0);
            } catch (Exception ignored) {}
        }

        // 최근 N거래일 확정 수급 (과거 -> 최근)
        List<Map<String, Object>> invRows = jdbcTemplate.queryForList(
                "SELECT bsop_date, close_price, volume, individual_net_buy, foreign_net_buy, institution_net_buy " +
                "FROM ( " +
                "  SELECT bsop_date, close_price, volume, individual_net_buy, foreign_net_buy, institution_net_buy " +
                "  FROM daily_stock_investor WHERE stock_code = ? " +
                "  ORDER BY bsop_date DESC LIMIT ? " +
                ") t ORDER BY bsop_date ASC",
                cleanCode, limitDays);

        // 공매도 데이터 맵 (yyyyMMdd -> row)
        Map<String, Map<String, Object>> shortMap = new HashMap<>();
        try {
            List<Map<String, Object>> shortRows = jdbcTemplate.queryForList(
                    "SELECT DATE_FORMAT(bsop_date, '%Y%m%d') AS dt, short_ratio, total_short_ratio, avg_short_price " +
                    "FROM daily_short_selling WHERE stock_code = ? ORDER BY bsop_date DESC LIMIT ?",
                    cleanCode, limitDays + 10);
            for (Map<String, Object> sr : shortRows) {
                shortMap.put(String.valueOf(sr.get("dt")), sr);
            }
        } catch (Exception ignored) {}

        long cumF = 0L, cumI = 0L, cumP = 0L;
        long totalFAmt = 0L, totalIAmt = 0L;
        boolean hasShort = false;
        List<Map<String, Object>> rows = new ArrayList<>();
        Double prevClose = null;

        for (Map<String, Object> r : invRows) {
            String dt = String.valueOf(r.get("bsop_date"));
            double close = toDouble(r.get("close_price"));
            long vol = toLong(r.get("volume"));
            long ind = toLong(r.get("individual_net_buy"));
            long frg = toLong(r.get("foreign_net_buy"));
            long inst = toLong(r.get("institution_net_buy"));

            cumF += frg;
            cumI += inst;
            cumP += ind;

            long fAmt = Math.round(frg * close);
            long iAmt = Math.round(inst * close);
            totalFAmt += fAmt;
            totalIAmt += iAmt;

            double chgRate = (prevClose != null && prevClose > 0)
                    ? Math.round(((close - prevClose) / prevClose) * 10000.0) / 100.0 : 0.0;
            prevClose = close;

            Map<String, Object> item = new LinkedHashMap<>();
            item.put("bsopDate", dt);
            item.put("label", dt.length() == 8 ? dt.substring(4, 6) + "." + dt.substring(6, 8) : dt);
            item.put("closePrice", close);
            item.put("changeRate", chgRate);
            item.put("volume", vol);
            item.put("foreignNetBuy", frg);
            item.put("institutionNetBuy", inst);
            item.put("individualNetBuy", ind);
            item.put("cumForeign", cumF);
            item.put("cumInstitution", cumI);
            item.put("cumIndividual", cumP);
            item.put("foreignAmtBil", round1(fAmt / 100_000_000.0));
            item.put("instAmtBil", round1(iAmt / 100_000_000.0));

            Map<String, Object> sr = shortMap.get(dt);
            if (sr != null && toDouble(sr.get("total_short_ratio")) > 0) {
                hasShort = true;
                item.put("shortRatio", round2(toDouble(sr.get("short_ratio"))));
                item.put("totalShortRatio", round2(toDouble(sr.get("total_short_ratio"))));
                item.put("avgShortPrice", toDouble(sr.get("avg_short_price")));
            } else {
                item.put("shortRatio", null);
                item.put("totalShortRatio", null);
                item.put("avgShortPrice", null);
            }
            rows.add(item);
        }

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("stockCode", cleanCode);
        res.put("stockName", stockName);
        res.put("days", limitDays);
        res.put("hasShort", hasShort);
        res.put("summary", Map.of(
                "rowCount", rows.size(),
                "cumForeignQty", cumF,
                "cumInstQty", cumI,
                "cumIndivQty", cumP,
                "totalForeignAmtBil", round1(totalFAmt / 100_000_000.0),
                "totalInstAmtBil", round1(totalIAmt / 100_000_000.0),
                "lastClose", rows.isEmpty() ? 0.0 : rows.get(rows.size() - 1).get("closePrice"),
                "lastDate", rows.isEmpty() ? "" : rows.get(rows.size() - 1).get("bsopDate")
        ));
        res.put("rows", rows);
        return res;
    }

    /**
     * 2) 최근 N거래일 시장 체온계 / 수급 캘린더
     */
    @GetMapping("/market-breadth")
    public Map<String, Object> getMarketBreadth(
            Authentication authentication,
            @RequestParam(defaultValue = "30") int days) {
        validateAdmin(authentication);
        int limitDays = Math.max(5, Math.min(90, days));

        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT bsop_date, " +
                "  COUNT(*) AS total_cnt, " +
                "  SUM(CASE WHEN prev_close > 0 AND close_price > prev_close THEN 1 ELSE 0 END) AS up_cnt, " +
                "  SUM(CASE WHEN prev_close > 0 AND close_price < prev_close THEN 1 ELSE 0 END) AS down_cnt, " +
                "  SUM(CASE WHEN prev_close > 0 AND close_price = prev_close THEN 1 ELSE 0 END) AS flat_cnt, " +
                "  ROUND(SUM(foreign_net_buy * close_price) / 100000000, 1) AS foreign_bil, " +
                "  ROUND(SUM(institution_net_buy * close_price) / 100000000, 1) AS inst_bil, " +
                "  ROUND(SUM(individual_net_buy * close_price) / 100000000, 1) AS indiv_bil, " +
                "  ROUND(SUM(volume * close_price) / 1000000000000, 2) AS trade_tril " +
                "FROM ( " +
                "  SELECT stock_code, bsop_date, close_price, volume, foreign_net_buy, institution_net_buy, individual_net_buy, " +
                "         LAG(close_price) OVER(PARTITION BY stock_code ORDER BY bsop_date ASC) AS prev_close " +
                "  FROM daily_stock_investor " +
                "  WHERE bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ? DAY), '%Y%m%d') " +
                ") t " +
                "WHERE prev_close IS NOT NULL AND prev_close > 0 " +
                "GROUP BY bsop_date " +
                "ORDER BY bsop_date DESC LIMIT ?",
                Math.min(180, limitDays * 2 + 20), limitDays);

        Collections.reverse(raw);
        List<Map<String, Object>> list = new ArrayList<>();
        for (Map<String, Object> r : raw) {
            String dt = String.valueOf(r.get("bsop_date"));
            int total = (int) toLong(r.get("total_cnt"));
            int up = (int) toLong(r.get("up_cnt"));
            int down = (int) toLong(r.get("down_cnt"));
            int flat = (int) toLong(r.get("flat_cnt"));
            double upRatio = total > 0 ? round1((up * 100.0) / total) : 0.0;
            double fBil = toDouble(r.get("foreign_bil"));
            double iBil = toDouble(r.get("inst_bil"));

            Map<String, Object> row = new LinkedHashMap<>();
            row.put("bsopDate", dt);
            row.put("label", dt.length() == 8 ? dt.substring(4, 6) + "." + dt.substring(6, 8) : dt);
            row.put("totalStocks", total);
            row.put("upCount", up);
            row.put("downCount", down);
            row.put("flatCount", flat);
            row.put("upRatioPct", upRatio);
            row.put("foreignAmtBil", fBil);
            row.put("instAmtBil", iBil);
            row.put("smartAmtBil", round1(fBil + iBil));
            row.put("indivAmtBil", toDouble(r.get("indiv_bil")));
            row.put("tradeAmtTril", toDouble(r.get("trade_tril")));
            list.add(row);
        }

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("days", limitDays);
        res.put("rows", list);
        res.put("latest", list.isEmpty() ? Collections.emptyMap() : list.get(list.size() - 1));
        return res;
    }

    /**
     * 3) 1,759종목 실시간 조건검색 스크리너
     */
    @GetMapping("/screener")
    public Map<String, Object> runScreener(
            Authentication authentication,
            @RequestParam(required = false, defaultValue = "") String conditions,
            @RequestParam(defaultValue = "0") double minAmountBil,
            @RequestParam(required = false, defaultValue = "") String q,
            @RequestParam(defaultValue = "100") int limit) {
        validateAdmin(authentication);
        List<Map<String, Object>> universe = getOrBuildScreenerUniverse();
        String todayYmd = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"))
                .format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE);
        Map<String, Map<String, Object>> liveMap = Collections.emptyMap();
        String liveMaxAt = "";
        if (screenerAsOfDate != null && !screenerAsOfDate.isEmpty() && todayYmd.compareTo(screenerAsOfDate) > 0) {
            liveMap = getOrLoadTodayIntradayMap();
            liveMaxAt = liveOverlayMaxAt;
        }

        Set<String> condSet = Arrays.stream(conditions.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toSet());
        String query = q == null ? "" : q.trim().toLowerCase();
        int maxRows = Math.max(10, Math.min(300, limit));

        List<Map<String, Object>> matched = new ArrayList<>();
        int liveCount = 0;
        for (Map<String, Object> item : universe) {
            if (minAmountBil > 0 && toDouble(item.get("tradeAmtBil")) < minAmountBil) continue;
            if (!query.isEmpty()) {
                String name = String.valueOf(item.getOrDefault("stockName", "")).toLowerCase();
                String code = String.valueOf(item.getOrDefault("stockCode", "")).toLowerCase();
                if (!name.contains(query) && !code.contains(query)) continue;
            }
            @SuppressWarnings("unchecked")
            Set<String> flags = (Set<String>) item.get("_flags");
            boolean ok = true;
            for (String c : condSet) {
                if (!flags.contains(c)) {
                    ok = false;
                    break;
                }
            }
            if (ok) {
                Map<String, Object> clean = new LinkedHashMap<>(item);
                clean.remove("_flags");

                String code = String.valueOf(clean.get("stockCode"));
                String bsopDate = String.valueOf(clean.getOrDefault("bsopDate", ""));
                double prevClose = toDouble(clean.get("closePrice"));
                double prevChg = toDouble(clean.get("changeRate"));
                Map<String, Object> live = (todayYmd.compareTo(bsopDate) > 0) ? liveMap.get(code) : null;
                if (live != null) {
                    double livePrice = toDouble(live.get("price"));
                    double liveChg = prevClose > 0 ? round2(((livePrice - prevClose) / prevClose) * 100.0) : 0.0;
                    clean.put("hasLive", true);
                    clean.put("livePrice", livePrice);
                    clean.put("liveChangeRate", liveChg);
                    clean.put("liveCapturedAt", String.valueOf(live.getOrDefault("captured_at", "")));
                    clean.put("displayPrice", livePrice);
                    clean.put("displayChangeRate", liveChg);
                    liveCount++;
                } else {
                    clean.put("hasLive", false);
                    clean.put("livePrice", null);
                    clean.put("liveChangeRate", null);
                    clean.put("liveCapturedAt", null);
                    clean.put("displayPrice", prevClose);
                    clean.put("displayChangeRate", prevChg);
                }
                matched.add(clean);
            }
        }

        // 기본 정렬: 거래대금 내림차순
        matched.sort((a, b) -> Double.compare(toDouble(b.get("tradeAmtBil")), toDouble(a.get("tradeAmtBil"))));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("asOfDate", screenerAsOfDate);
        res.put("liveCount", liveCount);
        res.put("liveAsOfAt", liveMaxAt);
        res.put("universeCount", universe.size());
        res.put("totalMatched", matched.size());
        res.put("items", matched.size() > maxRows ? matched.subList(0, maxRows) : matched);
        return res;
    }

    private synchronized Map<String, Map<String, Object>> getOrLoadTodayIntradayMap() {
        long now = System.currentTimeMillis();
        if (!liveOverlayCache.isEmpty() && (now - liveOverlayCacheAtMs) < LIVE_OVERLAY_TTL_MS) {
            return liveOverlayCache;
        }
        Map<String, Map<String, Object>> map = new HashMap<>();
        String maxAt = "";
        try {
            List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                    "SELECT h.stock_code, h.price, DATE_FORMAT(h.captured_at, '%Y-%m-%d %H:%i:%s') AS captured_at " +
                    "FROM stock_intraday_history h " +
                    "INNER JOIN ( " +
                    "    SELECT stock_code, MAX(id) AS max_id " +
                    "    FROM stock_intraday_history " +
                    "    WHERE captured_at >= CURDATE() AND price > 0 " +
                    "    GROUP BY stock_code " +
                    ") m ON h.id = m.max_id");
            for (Map<String, Object> r : rows) {
                String code = String.valueOf(r.get("stock_code"));
                String capAt = String.valueOf(r.getOrDefault("captured_at", ""));
                if (capAt.compareTo(maxAt) > 0) maxAt = capAt;
                map.put(code, r);
            }
        } catch (Exception e) {
            log.warn(">>> [StockAnalytics] Failed to load today intraday overlay: {}", e.getMessage());
        }
        liveOverlayCache = map;
        liveOverlayMaxAt = maxAt;
        liveOverlayCacheAtMs = now;
        return map;
    }

    private synchronized List<Map<String, Object>> getOrBuildScreenerUniverse() {
        long now = System.currentTimeMillis();
        if (!screenerCache.isEmpty() && (now - screenerCacheAtMs) < SCREENER_CACHE_TTL_MS) {
            return screenerCache;
        }

        Map<String, String> nameMap = new HashMap<>();
        try {
            List<Map<String, Object>> masters = jdbcTemplate.queryForList("SELECT stock_code, stock_name FROM stock_master");
            for (Map<String, Object> m : masters) {
                nameMap.put(String.valueOf(m.get("stock_code")), String.valueOf(m.get("stock_name")));
            }
        } catch (Exception ignored) {}

        // 최근 110일 (~70거래일) 확정 일봉 로드
        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT stock_code, bsop_date, close_price, volume, foreign_net_buy, institution_net_buy, individual_net_buy " +
                "FROM daily_stock_investor " +
                "WHERE bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 110 DAY), '%Y%m%d') " +
                "  AND close_price > 0 AND volume > 0 " +
                "ORDER BY stock_code, bsop_date ASC");

        Map<String, List<Map<String, Object>>> byCode = new HashMap<>();
        String maxDate = "";
        for (Map<String, Object> r : raw) {
            String c = String.valueOf(r.get("stock_code"));
            String dt = String.valueOf(r.get("bsop_date"));
            if (dt.compareTo(maxDate) > 0) maxDate = dt;
            byCode.computeIfAbsent(c, k -> new ArrayList<>()).add(r);
        }

        List<Map<String, Object>> result = new ArrayList<>();
        for (Map.Entry<String, List<Map<String, Object>>> e : byCode.entrySet()) {
            List<Map<String, Object>> rows = e.getValue();
            int n = rows.size();
            if (n < 6) continue;

            String code = e.getKey();
            Map<String, Object> last = rows.get(n - 1);
            Map<String, Object> prev = rows.get(n - 2);
            double close = toDouble(last.get("close_price"));
            double prevClose = toDouble(prev.get("close_price"));
            long vol = toLong(last.get("volume"));
            long fBuy = toLong(last.get("foreign_net_buy"));
            long iBuy = toLong(last.get("institution_net_buy"));
            long indBuy = toLong(last.get("individual_net_buy"));

            double chgRate = prevClose > 0 ? round2(((close - prevClose) / prevClose) * 100.0) : 0.0;
            double tradeAmtBil = round1((close * vol) / 100_000_000.0);
            double fAmtBil = round1((fBuy * close) / 100_000_000.0);
            double iAmtBil = round1((iBuy * close) / 100_000_000.0);

            double ma5 = avgClose(rows, n - 5, n);
            double ma20 = n >= 20 ? avgClose(rows, n - 20, n) : 0.0;
            double ma60 = n >= 60 ? avgClose(rows, n - 60, n) : 0.0;
            double prevMa5 = n >= 6 ? avgClose(rows, n - 6, n - 1) : 0.0;
            double prevMa20 = n >= 21 ? avgClose(rows, n - 21, n - 1) : 0.0;
            double prevMa60 = n >= 61 ? avgClose(rows, n - 61, n - 1) : 0.0;

            double prev5AvgVol = avgVol(rows, Math.max(0, n - 6), n - 1);
            double volSurge = prev5AvgVol > 0 ? round2(vol / prev5AvgVol) : 1.0;

            double max60 = 0.0;
            for (int i = Math.max(0, n - 60); i < n; i++) {
                max60 = Math.max(max60, toDouble(rows.get(i).get("close_price")));
            }
            double highGapPct = max60 > 0 ? round2(((close - max60) / max60) * 100.0) : 0.0;

            double ret5d = 0.0;
            if (n >= 6) {
                double c5 = toDouble(rows.get(n - 6).get("close_price"));
                if (c5 > 0) ret5d = ((close - c5) / c5) * 100.0;
            }

            Set<String> flags = new HashSet<>();
            List<String> tags = new ArrayList<>();

            if (ma60 > 0 && ma20 > 0 && ma5 > ma20 && ma20 > ma60) {
                flags.add("fullBull");
                tags.add("완전정배열");
            }
            if (ma60 > 0 && prevMa60 > 0 && ma20 > ma60 && prevMa20 <= prevMa60) {
                flags.add("midGolden");
                tags.add("중기골크");
            }
            if (ma20 > 0 && prevMa20 > 0 && ma5 > ma20 && prevMa5 <= prevMa20) {
                flags.add("shortGolden");
                tags.add("단기골크");
            }
            if (fBuy > 0 && iBuy > 0) {
                flags.add("dualBuy");
                tags.add(indBuy < 0 ? "외인기관쌍끌이" : "메이저양매수");
            }
            if (fBuy > 0) flags.add("foreignBuy");
            if (iBuy > 0) flags.add("instBuy");
            if (volSurge >= 2.0) {
                flags.add("volSurge");
                tags.add("거래량폭발");
            }
            if (max60 > 0 && close >= max60 * 0.95) {
                flags.add("nearHigh");
                tags.add("신고가근접");
            }
            if (ret5d <= -7.0 && chgRate > 0) {
                flags.add("oversoldBounce");
                tags.add("낙폭반등");
            }

            Map<String, Object> item = new LinkedHashMap<>();
            item.put("stockCode", code);
            item.put("stockName", nameMap.getOrDefault(code, code));
            item.put("bsopDate", String.valueOf(last.get("bsop_date")));
            item.put("closePrice", close);
            item.put("changeRate", chgRate);
            item.put("tradeAmtBil", tradeAmtBil);
            item.put("volSurge", volSurge);
            item.put("foreignAmtBil", fAmtBil);
            item.put("instAmtBil", iAmtBil);
            item.put("highGapPct", highGapPct);
            item.put("ma5", Math.round(ma5));
            item.put("ma20", Math.round(ma20));
            item.put("ma60", Math.round(ma60));
            item.put("tags", tags);
            item.put("_flags", flags);
            result.add(item);
        }

        screenerAsOfDate = maxDate;
        screenerCache = result;
        screenerCacheAtMs = now;
        log.info(">>> [StockAnalytics] Screener universe built: {} stocks (asOf={})", result.size(), maxDate);
        return result;
    }

    /**
     * [v57.0] 4) 업종(섹터) 수급 로테이션 레이더 (79개 업종 × 2,000종목 확정 수급)
     */
    @GetMapping("/sector-rotation")
    public Map<String, Object> getSectorRotation(
            Authentication authentication,
            @RequestParam(defaultValue = "5") int days) {
        validateAdmin(authentication);
        int windowDays = Math.max(1, Math.min(60, days));
        return withQuantLabCache("sector:" + windowDays, () -> computeSectorRotation(windowDays));
    }

    private Map<String, Object> computeSectorRotation(int windowDays) {

        List<String> recentDates = jdbcTemplate.queryForList(
                "SELECT DISTINCT bsop_date FROM daily_stock_investor ORDER BY bsop_date DESC LIMIT ?",
                String.class, windowDays);
        if (recentDates.isEmpty()) {
            return Map.of("days", windowDays, "startDate", "", "endDate", "", "items", Collections.emptyList());
        }
        String endDate = recentDates.get(0);
        String startDate = recentDates.get(recentDates.size() - 1);

        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT m.industry_name AS industryName, d.stock_code AS stockCode, m.stock_name AS stockName, " +
                "  SUM(d.foreign_net_buy * d.close_price) / 100000000.0 AS fBil, " +
                "  SUM(d.institution_net_buy * d.close_price) / 100000000.0 AS iBil, " +
                "  SUM(d.volume * d.close_price) / 100000000.0 AS tradeBil, " +
                "  SUBSTRING_INDEX(GROUP_CONCAT(d.close_price ORDER BY d.bsop_date ASC), ',', 1) AS firstClose, " +
                "  SUBSTRING_INDEX(GROUP_CONCAT(d.close_price ORDER BY d.bsop_date DESC), ',', 1) AS lastClose " +
                "FROM daily_stock_investor d " +
                "JOIN stock_master m ON d.stock_code COLLATE utf8mb4_unicode_ci = m.stock_code COLLATE utf8mb4_unicode_ci " +
                "WHERE d.bsop_date >= ? AND d.bsop_date <= ? " +
                "  AND d.close_price > 0 AND d.volume > 0 " +
                "  AND m.industry_name IS NOT NULL AND m.industry_name <> '' " +
                "GROUP BY m.industry_name, d.stock_code, m.stock_name",
                startDate, endDate);

        Map<String, List<Map<String, Object>>> byInd = new HashMap<>();
        for (Map<String, Object> r : raw) {
            String ind = String.valueOf(r.get("industryName"));
            byInd.computeIfAbsent(ind, k -> new ArrayList<>()).add(r);
        }

        List<Map<String, Object>> items = new ArrayList<>();
        for (Map.Entry<String, List<Map<String, Object>>> e : byInd.entrySet()) {
            List<Map<String, Object>> stocks = e.getValue();
            if (stocks.size() < 2) continue;
            double fSum = 0, iSum = 0, tSum = 0, retSum = 0;
            int upCnt = 0;
            for (Map<String, Object> s : stocks) {
                double f = toDouble(s.get("fBil"));
                double i = toDouble(s.get("iBil"));
                double t = toDouble(s.get("tradeBil"));
                double fc = toDouble(s.get("firstClose"));
                double lc = toDouble(s.get("lastClose"));
                double ret = fc > 0 ? ((lc - fc) / fc) * 100.0 : 0.0;
                s.put("_smartBil", f + i);
                s.put("_ret", ret);
                fSum += f; iSum += i; tSum += t; retSum += ret;
                if (ret > 0) upCnt++;
            }
            stocks.sort((a, b) -> Double.compare(toDouble(b.get("_smartBil")), toDouble(a.get("_smartBil"))));
            List<Map<String, Object>> leaders = new ArrayList<>();
            for (int k = 0; k < Math.min(3, stocks.size()); k++) {
                Map<String, Object> st = stocks.get(k);
                Map<String, Object> ld = new LinkedHashMap<>();
                ld.put("stockCode", st.get("stockCode"));
                ld.put("stockName", st.get("stockName"));
                ld.put("smartBil", round1(toDouble(st.get("_smartBil"))));
                ld.put("retPct", round2(toDouble(st.get("_ret"))));
                leaders.add(ld);
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("industryName", e.getKey());
            row.put("stockCount", stocks.size());
            row.put("foreignBil", round1(fSum));
            row.put("instBil", round1(iSum));
            row.put("smartBil", round1(fSum + iSum));
            row.put("tradeBil", round1(tSum));
            row.put("avgRetPct", round2(retSum / stocks.size()));
            row.put("upRatioPct", round1((upCnt * 100.0) / stocks.size()));
            row.put("leaders", leaders);
            items.add(row);
        }
        items.sort((a, b) -> Double.compare(toDouble(b.get("smartBil")), toDouble(a.get("smartBil"))));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("days", recentDates.size());
        res.put("startDate", startDate);
        res.put("endDate", endDate);
        res.put("totalIndustries", items.size());
        res.put("items", items);
        return res;
    }

    /**
     * [v57.0] 5) 외국인·기관 연속 순매수 랭킹 (2,000종목 확정 수급)
     */
    @GetMapping("/consecutive-buy")
    public Map<String, Object> getConsecutiveBuy(
            Authentication authentication,
            @RequestParam(defaultValue = "foreign") String type,
            @RequestParam(defaultValue = "3") int minDays,
            @RequestParam(defaultValue = "amount") String sort,
            @RequestParam(defaultValue = "50") int limit) {
        validateAdmin(authentication);
        int needDays = Math.max(2, Math.min(15, minDays));
        int maxRows = Math.max(10, Math.min(150, limit));
        String key = "streak:" + type.toLowerCase() + ":" + needDays + ":" + sort.toLowerCase() + ":" + maxRows;
        return withQuantLabCache(key, () -> computeConsecutiveBuy(type, needDays, sort, maxRows));
    }

    private Map<String, Object> computeConsecutiveBuy(String type, int needDays, String sort, int maxRows) {

        List<String> recentDates = jdbcTemplate.queryForList(
                "SELECT DISTINCT bsop_date FROM daily_stock_investor ORDER BY bsop_date DESC LIMIT 20",
                String.class);
        if (recentDates.isEmpty()) {
            return Map.of("type", type, "minDays", needDays, "asOfDate", "", "items", Collections.emptyList());
        }
        String asOf = recentDates.get(0);
        String startDate = recentDates.get(recentDates.size() - 1);

        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT d.stock_code, m.stock_name, m.industry_name, d.bsop_date, d.close_price, d.volume, " +
                "  d.foreign_net_buy, d.institution_net_buy " +
                "FROM daily_stock_investor d " +
                "LEFT JOIN stock_master m ON d.stock_code COLLATE utf8mb4_unicode_ci = m.stock_code COLLATE utf8mb4_unicode_ci " +
                "WHERE d.bsop_date >= ? AND d.close_price > 0 " +
                "ORDER BY d.stock_code, d.bsop_date DESC",
                startDate);

        Map<String, List<Map<String, Object>>> byCode = new HashMap<>();
        for (Map<String, Object> r : raw) {
            byCode.computeIfAbsent(String.valueOf(r.get("stock_code")), k -> new ArrayList<>()).add(r);
        }

        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map.Entry<String, List<Map<String, Object>>> e : byCode.entrySet()) {
            List<Map<String, Object>> rows = e.getValue();
            if (rows.isEmpty()) continue;
            int streak = 0;
            double streakAmtBil = 0.0;
            long streakQty = 0L;
            for (int ri = 0; ri < rows.size() && ri < recentDates.size(); ri++) {
                Map<String, Object> r = rows.get(ri);
                // 최신 거래일 누락 또는 중간 거래일 공백이 있으면 연속성 종료
                if (!recentDates.get(ri).equals(String.valueOf(r.get("bsop_date")))) {
                    break;
                }
                long f = toLong(r.get("foreign_net_buy"));
                long i = toLong(r.get("institution_net_buy"));
                double close = toDouble(r.get("close_price"));
                boolean ok;
                long qty;
                if ("inst".equalsIgnoreCase(type)) { ok = i > 0; qty = i; }
                else if ("dual".equalsIgnoreCase(type)) { ok = f > 0 && i > 0; qty = f + i; }
                else { ok = f > 0; qty = f; }
                if (ok) {
                    streak++;
                    streakQty += qty;
                    streakAmtBil += (qty * close) / 100_000_000.0;
                } else {
                    break;
                }
            }
            if (streak >= needDays) {
                Map<String, Object> last = rows.get(0);
                double close = toDouble(last.get("close_price"));
                double prevClose = rows.size() > 1 ? toDouble(rows.get(1).get("close_price")) : close;
                double chg = prevClose > 0 ? round2(((close - prevClose) / prevClose) * 100.0) : 0.0;
                double firstClose = toDouble(rows.get(Math.min(streak, rows.size() - 1)).get("close_price"));
                double streakRet = firstClose > 0 ? round2(((close - firstClose) / firstClose) * 100.0) : 0.0;

                Map<String, Object> item = new LinkedHashMap<>();
                item.put("stockCode", e.getKey());
                item.put("stockName", last.get("stock_name") != null ? last.get("stock_name") : e.getKey());
                item.put("industryName", last.get("industry_name") != null ? last.get("industry_name") : "-");
                item.put("closePrice", close);
                item.put("changeRate", chg);
                item.put("streakDays", streak);
                item.put("streakQty", streakQty);
                item.put("streakAmtBil", round1(streakAmtBil));
                item.put("streakRetPct", streakRet);
                matched.add(item);
            }
        }
        if ("streak".equalsIgnoreCase(sort)) {
            matched.sort((a, b) -> {
                int cmp = Integer.compare((int) toLong(b.get("streakDays")), (int) toLong(a.get("streakDays")));
                if (cmp != 0) return cmp;
                return Double.compare(toDouble(b.get("streakAmtBil")), toDouble(a.get("streakAmtBil")));
            });
        } else {
            matched.sort((a, b) -> {
                int cmp = Double.compare(toDouble(b.get("streakAmtBil")), toDouble(a.get("streakAmtBil")));
                if (cmp != 0) return cmp;
                return Integer.compare((int) toLong(b.get("streakDays")), (int) toLong(a.get("streakDays")));
            });
        }

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("type", type);
        res.put("minDays", needDays);
        res.put("sort", sort);
        res.put("asOfDate", asOf);
        res.put("totalMatched", matched.size());
        res.put("items", matched.size() > maxRows ? matched.subList(0, maxRows) : matched);
        return res;
    }

    /**
     * [v57.0] 6) AI 추천 자체 성적 vs KIS 모의계좌 실체결 비교
     */
    @GetMapping("/reco-vs-actual")
    public Map<String, Object> getRecoVsActual(
            Authentication authentication,
            @RequestParam(defaultValue = "30") int days) {
        validateAdmin(authentication);
        int windowDays = Math.max(7, Math.min(180, days));

        Map<String, Object> recoSum = jdbcTemplate.queryForMap(
                "SELECT COUNT(*) AS cnt, " +
                "  SUM(CASE WHEN hit_result='SUCCESS' THEN 1 ELSE 0 END) AS wins, " +
                "  ROUND(COALESCE(AVG(CASE WHEN price_at_recom > 0 THEN (price_after_3d - price_at_recom)/price_at_recom*100 END), 0), 2) AS avgRet, " +
                "  SUM(CASE WHEN total_score >= 65 THEN 1 ELSE 0 END) AS cnt65, " +
                "  SUM(CASE WHEN total_score >= 65 AND hit_result='SUCCESS' THEN 1 ELSE 0 END) AS wins65, " +
                "  ROUND(COALESCE(AVG(CASE WHEN total_score >= 65 AND price_at_recom > 0 THEN (price_after_3d - price_at_recom)/price_at_recom*100 END), 0), 2) AS avgRet65 " +
                "FROM ai_next_leaders " +
                "WHERE hit_result IN ('SUCCESS','FAIL') AND captured_at >= DATE_SUB(NOW(), INTERVAL ? DAY)",
                windowDays);

        Map<String, Object> actualSum = jdbcTemplate.queryForMap(
                "SELECT " +
                "  SUM(CASE WHEN COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND COALESCE(reason,'') NOT LIKE '%수동주문%' THEN 1 ELSE 0 END) AS sellCnt, " +
                "  SUM(CASE WHEN COALESCE(reason,'') LIKE '%접수대기%' OR COALESCE(reason,'') LIKE '%체결확인중%' THEN 1 ELSE 0 END) AS pendingSellCnt, " +
                "  SUM(CASE WHEN COALESCE(reason,'') LIKE '%수동주문%' THEN 1 ELSE 0 END) AS manualSellCnt, " +
                "  SUM(CASE WHEN COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND COALESCE(reason,'') NOT LIKE '%수동주문%' AND realized_pnl > 0 THEN 1 ELSE 0 END) AS wins, " +
                "  COALESCE(SUM(CASE WHEN COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND COALESCE(reason,'') NOT LIKE '%수동주문%' THEN realized_pnl ELSE 0 END), 0) AS totalPnl, " +
                "  COALESCE(SUM(CASE WHEN COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND COALESCE(reason,'') NOT LIKE '%수동주문%' THEN fee ELSE 0 END), 0) AS totalFee, " +
                "  COALESCE(AVG(CASE WHEN COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND COALESCE(reason,'') NOT LIKE '%수동주문%' AND total_amount > 0 THEN (realized_pnl / total_amount) * 100 END), 0) AS avgRet " +
                "FROM ai_paper_trades " +
                "WHERE usr_id LIKE '%KIS%' AND side='SELL' AND traded_at >= DATE_SUB(NOW(), INTERVAL ? DAY)",
                windowDays);

        List<Map<String, Object>> recoDaily = jdbcTemplate.queryForList(
                "SELECT DATE_FORMAT(captured_at, '%m.%d') AS dt, COUNT(*) AS cnt, " +
                "  ROUND(AVG((price_after_3d - price_at_recom)/price_at_recom*100), 2) AS recoAvgRet " +
                "FROM ai_next_leaders " +
                "WHERE hit_result IN ('SUCCESS','FAIL') AND price_at_recom > 0 AND captured_at >= DATE_SUB(NOW(), INTERVAL ? DAY) " +
                "GROUP BY DATE_FORMAT(captured_at, '%m.%d') ORDER BY MIN(captured_at) ASC",
                windowDays);

        List<Map<String, Object>> actualDaily = jdbcTemplate.queryForList(
                "SELECT DATE_FORMAT(traded_at, '%m.%d') AS dt, COUNT(*) AS cnt, " +
                "  SUM(realized_pnl) AS pnl, " +
                "  ROUND(AVG(CASE WHEN total_amount > 0 THEN (realized_pnl/total_amount)*100 ELSE 0 END), 2) AS actualAvgRet " +
                "FROM ai_paper_trades " +
                "WHERE usr_id LIKE '%KIS%' AND side='SELL' " +
                "  AND COALESCE(reason,'') NOT LIKE '%접수대기%' AND COALESCE(reason,'') NOT LIKE '%체결확인중%' AND COALESCE(reason,'') NOT LIKE '%수동주문%' " +
                "  AND traded_at >= DATE_SUB(NOW(), INTERVAL ? DAY) " +
                "GROUP BY DATE_FORMAT(traded_at, '%m.%d') ORDER BY MIN(traded_at) ASC",
                windowDays);

        // 일자별 병합
        Map<String, Map<String, Object>> dailyMap = new LinkedHashMap<>();
        for (Map<String, Object> r : recoDaily) {
            String dt = String.valueOf(r.get("dt"));
            Map<String, Object> m = dailyMap.computeIfAbsent(dt, k -> new LinkedHashMap<>());
            m.put("date", dt);
            m.put("recoAvgRet", toDouble(r.get("recoAvgRet")));
            m.put("recoCnt", toLong(r.get("cnt")));
        }
        for (Map<String, Object> a : actualDaily) {
            String dt = String.valueOf(a.get("dt"));
            Map<String, Object> m = dailyMap.computeIfAbsent(dt, k -> new LinkedHashMap<>());
            m.put("date", dt);
            m.put("actualAvgRet", toDouble(a.get("actualAvgRet")));
            m.put("actualPnl", toLong(a.get("pnl")));
            m.put("actualCnt", toLong(a.get("cnt")));
        }

        long rCnt = toLong(recoSum.get("cnt")), rWins = toLong(recoSum.get("wins"));
        long rCnt65 = toLong(recoSum.get("cnt65")), rWins65 = toLong(recoSum.get("wins65"));
        long aCnt = toLong(actualSum.get("sellCnt")), aWins = toLong(actualSum.get("wins"));

        Map<String, Object> recoOut = new LinkedHashMap<>();
        recoOut.put("count", rCnt);
        recoOut.put("wins", rWins);
        recoOut.put("hitRate", rCnt > 0 ? round1((rWins * 100.0) / rCnt) : 0.0);
        recoOut.put("avgRet", round2(toDouble(recoSum.get("avgRet"))));
        recoOut.put("count65", rCnt65);
        recoOut.put("hitRate65", rCnt65 > 0 ? round1((rWins65 * 100.0) / rCnt65) : 0.0);
        recoOut.put("avgRet65", round2(toDouble(recoSum.get("avgRet65"))));

        Map<String, Object> actualOut = new LinkedHashMap<>();
        actualOut.put("sellCount", aCnt);
        actualOut.put("pendingSellCount", toLong(actualSum.get("pendingSellCnt")));
        actualOut.put("manualSellCount", toLong(actualSum.get("manualSellCnt")));
        actualOut.put("wins", aWins);
        actualOut.put("hitRate", aCnt > 0 ? round1((aWins * 100.0) / aCnt) : 0.0);
        actualOut.put("totalPnl", toLong(actualSum.get("totalPnl")));
        actualOut.put("totalFee", toLong(actualSum.get("totalFee")));
        actualOut.put("avgRet", round2(toDouble(actualSum.get("avgRet"))));

        String verdict;
        if (rCnt == 0 && aCnt == 0) verdict = "비교할 검증 데이터가 아직 없습니다.";
        else if (aCnt == 0) verdict = "비교 대기: KIS 실체결 매도 표본이 아직 없습니다. (추천 검증 " + rCnt + "건)";
        else if (rCnt == 0) verdict = "비교 대기: 추천 T+3 채점 표본이 아직 없습니다. (실체결 " + aCnt + "건)";
        else if (toDouble(recoOut.get("avgRet")) > 0 && toDouble(actualOut.get("avgRet")) < 0)
            verdict = "추천 자체는 양수이나 실체결이 음수 → 진입 타이밍 또는 손절 규칙 점검 필요";
        else if (toDouble(recoOut.get("avgRet")) < 0 && toDouble(actualOut.get("avgRet")) < 0)
            verdict = "추천·실체결 모두 음수 → AI 모델/가중치 및 장세 필터 우선 점검 필요";
        else if (toDouble(recoOut.get("avgRet")) > 0 && toDouble(actualOut.get("avgRet")) >= 0)
            verdict = "추천·실체결 모두 양수 → 현재 전략과 필터가 조화롭게 작동 중";
        else
            verdict = "실체결 방어력이 추천 평균보다 우수 → 진입·손절 필터 효과 확인";

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("days", windowDays);
        res.put("reco", recoOut);
        res.put("actual", actualOut);
        res.put("daily", new ArrayList<>(dailyMap.values()));
        res.put("verdict", verdict);
        return res;
    }

    /**
     * [v57.1] 7) 거래대금 폭발 · 이상수급 레이더 (20일 평균 대비 거래대금 N배↑ + 외인/기관 유입)
     */
    @GetMapping("/volume-anomaly")
    public Map<String, Object> getVolumeAnomaly(
            Authentication authentication,
            @RequestParam(defaultValue = "3.0") double minMult,
            @RequestParam(defaultValue = "5.0") double minSmartBil,
            @RequestParam(defaultValue = "60") int limit) {
        validateAdmin(authentication);
        double multThreshold = Math.max(1.2, Math.min(20.0, minMult));
        double smartThreshold = Math.max(0.0, Math.min(500.0, minSmartBil));
        int maxRows = Math.max(10, Math.min(150, limit));
        String key = "anomaly:" + multThreshold + ":" + smartThreshold + ":" + maxRows;
        return withQuantLabCache(key, () -> computeVolumeAnomaly(multThreshold, smartThreshold, maxRows));
    }

    private Map<String, Object> computeVolumeAnomaly(double multThreshold, double smartThreshold, int maxRows) {

        List<String> recentDates = jdbcTemplate.queryForList(
                "SELECT DISTINCT bsop_date FROM daily_stock_investor ORDER BY bsop_date DESC LIMIT 21",
                String.class);
        if (recentDates.size() < 2) {
            return Map.of("asOfDate", "", "totalMatched", 0, "items", Collections.emptyList());
        }
        String asOf = recentDates.get(0);
        String startDate = recentDates.get(recentDates.size() - 1);

        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT d.stock_code, m.stock_name, m.industry_name, d.bsop_date, d.close_price, d.volume, " +
                "  d.foreign_net_buy, d.institution_net_buy, d.individual_net_buy " +
                "FROM daily_stock_investor d " +
                "LEFT JOIN stock_master m ON d.stock_code COLLATE utf8mb4_unicode_ci = m.stock_code COLLATE utf8mb4_unicode_ci " +
                "WHERE d.bsop_date >= ? AND d.close_price > 0 AND d.volume > 0 " +
                "ORDER BY d.stock_code, d.bsop_date DESC",
                startDate);

        Map<String, List<Map<String, Object>>> byCode = new HashMap<>();
        for (Map<String, Object> r : raw) {
            byCode.computeIfAbsent(String.valueOf(r.get("stock_code")), k -> new ArrayList<>()).add(r);
        }

        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map.Entry<String, List<Map<String, Object>>> e : byCode.entrySet()) {
            List<Map<String, Object>> rows = e.getValue();
            if (rows.size() < 6) continue;
            Map<String, Object> last = rows.get(0);
            if (!asOf.equals(String.valueOf(last.get("bsop_date")))) continue;

            double close = toDouble(last.get("close_price"));
            long vol = toLong(last.get("volume"));
            double tradeAmtBil = (close * vol) / 100_000_000.0;
            if (tradeAmtBil < 1.0) continue;

            double prevAmtSum = 0.0;
            int prevCnt = 0;
            for (int i = 1; i < rows.size(); i++) {
                double pc = toDouble(rows.get(i).get("close_price"));
                long pv = toLong(rows.get(i).get("volume"));
                prevAmtSum += (pc * pv) / 100_000_000.0;
                prevCnt++;
            }
            if (prevCnt < 5 || prevAmtSum <= 0) continue;
            double avgAmt20 = prevAmtSum / prevCnt;
            double amtMult = tradeAmtBil / avgAmt20;

            double fBil = (toLong(last.get("foreign_net_buy")) * close) / 100_000_000.0;
            double iBil = (toLong(last.get("institution_net_buy")) * close) / 100_000_000.0;
            double smartBil = fBil + iBil;

            if (amtMult < multThreshold || smartBil < smartThreshold) continue;

            double prevClose = toDouble(rows.get(1).get("close_price"));
            double chg = prevClose > 0 ? round2(((close - prevClose) / prevClose) * 100.0) : 0.0;
            double smartSharePct = tradeAmtBil > 0 ? round1((smartBil / tradeAmtBil) * 100.0) : 0.0;

            Map<String, Object> item = new LinkedHashMap<>();
            item.put("stockCode", e.getKey());
            item.put("stockName", last.get("stock_name") != null ? last.get("stock_name") : e.getKey());
            item.put("industryName", last.get("industry_name") != null ? last.get("industry_name") : "-");
            item.put("closePrice", close);
            item.put("changeRate", chg);
            item.put("tradeAmtBil", round1(tradeAmtBil));
            item.put("avgAmt20Bil", round1(avgAmt20));
            item.put("amtMult", round2(amtMult));
            item.put("foreignBil", round1(fBil));
            item.put("instBil", round1(iBil));
            item.put("smartBil", round1(smartBil));
            item.put("smartSharePct", smartSharePct);
            item.put("isDualBuy", fBil > 0 && iBil > 0);
            matched.add(item);
        }

        matched.sort((a, b) -> {
            int cmp = Double.compare(toDouble(b.get("amtMult")), toDouble(a.get("amtMult")));
            if (cmp != 0) return cmp;
            return Double.compare(toDouble(b.get("smartBil")), toDouble(a.get("smartBil")));
        });

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("asOfDate", asOf);
        res.put("minMult", multThreshold);
        res.put("minSmartBil", smartThreshold);
        res.put("totalMatched", matched.size());
        res.put("items", matched.size() > maxRows ? matched.subList(0, maxRows) : matched);
        return res;
    }

    /**
     * [v57.1] 8) 세력 평단(20일 외인+기관 순매수 VWAP) 근접 · 눌림목 발굴
     */
    @GetMapping("/vwap-pullback")
    public Map<String, Object> getVwapPullback(
            Authentication authentication,
            @RequestParam(defaultValue = "-3.0") double minGap,
            @RequestParam(defaultValue = "2.0") double maxGap,
            @RequestParam(defaultValue = "10.0") double minSmartBil,
            @RequestParam(defaultValue = "60") int limit) {
        validateAdmin(authentication);
        double loGap = Math.max(-25.0, Math.min(20.0, minGap));
        double hiGap = Math.max(loGap, Math.min(30.0, maxGap));
        double smartThreshold = Math.max(0.0, Math.min(500.0, minSmartBil));
        int maxRows = Math.max(10, Math.min(150, limit));
        String key = "vwap:" + loGap + ":" + hiGap + ":" + smartThreshold + ":" + maxRows;
        return withQuantLabCache(key, () -> computeVwapPullback(loGap, hiGap, smartThreshold, maxRows));
    }

    private Map<String, Object> computeVwapPullback(double loGap, double hiGap, double smartThreshold, int maxRows) {

        List<String> recentDates = jdbcTemplate.queryForList(
                "SELECT DISTINCT bsop_date FROM daily_stock_investor ORDER BY bsop_date DESC LIMIT 20",
                String.class);
        if (recentDates.size() < 5) {
            return Map.of("asOfDate", "", "totalMatched", 0, "items", Collections.emptyList());
        }
        String asOf = recentDates.get(0);
        String startDate = recentDates.get(recentDates.size() - 1);

        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT d.stock_code, m.stock_name, m.industry_name, d.bsop_date, d.close_price, d.volume, " +
                "  d.foreign_net_buy, d.institution_net_buy " +
                "FROM daily_stock_investor d " +
                "LEFT JOIN stock_master m ON d.stock_code COLLATE utf8mb4_unicode_ci = m.stock_code COLLATE utf8mb4_unicode_ci " +
                "WHERE d.bsop_date >= ? AND d.close_price > 0 " +
                "ORDER BY d.stock_code, d.bsop_date DESC",
                startDate);

        Map<String, List<Map<String, Object>>> byCode = new HashMap<>();
        for (Map<String, Object> r : raw) {
            byCode.computeIfAbsent(String.valueOf(r.get("stock_code")), k -> new ArrayList<>()).add(r);
        }

        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map.Entry<String, List<Map<String, Object>>> e : byCode.entrySet()) {
            List<Map<String, Object>> rows = e.getValue();
            if (rows.size() < 5) continue;
            Map<String, Object> last = rows.get(0);
            if (!asOf.equals(String.valueOf(last.get("bsop_date")))) continue;

            double posNotional = 0.0;
            long posQty = 0L;
            int posDays = 0;
            double fSumBil = 0.0;
            double iSumBil = 0.0;

            for (Map<String, Object> r : rows) {
                double c = toDouble(r.get("close_price"));
                long f = toLong(r.get("foreign_net_buy"));
                long i = toLong(r.get("institution_net_buy"));
                long smartQty = f + i;
                fSumBil += (f * c) / 100_000_000.0;
                iSumBil += (i * c) / 100_000_000.0;
                if (smartQty > 0) {
                    posQty += smartQty;
                    posNotional += smartQty * c;
                    posDays++;
                }
            }
            double netSmartBil = fSumBil + iSumBil;
            if (posQty <= 0 || posDays < 3 || netSmartBil < smartThreshold) continue;

            double vwap20 = posNotional / posQty;
            double close = toDouble(last.get("close_price"));
            double prevClose = toDouble(rows.get(1).get("close_price"));
            double gapPct = ((close - vwap20) / vwap20) * 100.0;
            if (gapPct < loGap || gapPct > hiGap) continue;

            double chg = prevClose > 0 ? round2(((close - prevClose) / prevClose) * 100.0) : 0.0;
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("stockCode", e.getKey());
            item.put("stockName", last.get("stock_name") != null ? last.get("stock_name") : e.getKey());
            item.put("industryName", last.get("industry_name") != null ? last.get("industry_name") : "-");
            item.put("closePrice", close);
            item.put("changeRate", chg);
            item.put("vwap20", Math.round(vwap20));
            item.put("gapPct", round2(gapPct));
            item.put("posDays", posDays);
            item.put("foreignBil", round1(fSumBil));
            item.put("instBil", round1(iSumBil));
            item.put("netSmartBil", round1(netSmartBil));
            matched.add(item);
        }

        matched.sort((a, b) -> Double.compare(toDouble(b.get("netSmartBil")), toDouble(a.get("netSmartBil"))));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("asOfDate", asOf);
        res.put("startDate", startDate);
        res.put("minGap", loGap);
        res.put("maxGap", hiGap);
        res.put("minSmartBil", smartThreshold);
        res.put("totalMatched", matched.size());
        res.put("items", matched.size() > maxRows ? matched.subList(0, maxRows) : matched);
        return res;
    }

    /**
     * [v57.1] 9) 쌍끌이 vs 개인 쏠림 역발상 (수급 괴리)
     */
    @GetMapping("/flow-divergence")
    public Map<String, Object> getFlowDivergence(
            Authentication authentication,
            @RequestParam(defaultValue = "1") int days,
            @RequestParam(defaultValue = "20") int limit) {
        validateAdmin(authentication);
        int windowDays = Math.max(1, Math.min(20, days));
        int maxRows = Math.max(10, Math.min(50, limit));
        String key = "div:" + windowDays + ":" + maxRows;
        return withQuantLabCache(key, () -> computeFlowDivergence(windowDays, maxRows));
    }

    private Map<String, Object> computeFlowDivergence(int windowDays, int maxRows) {

        List<String> recentDates = jdbcTemplate.queryForList(
                "SELECT DISTINCT bsop_date FROM daily_stock_investor ORDER BY bsop_date DESC LIMIT ?",
                String.class, windowDays + 1);
        if (recentDates.isEmpty()) {
            return Map.of("days", windowDays, "startDate", "", "endDate", "", "dualBuy", Collections.emptyList(), "retailTrap", Collections.emptyList());
        }
        String endDate = recentDates.get(0);
        int sumCount = Math.min(windowDays, recentDates.size());
        String startDate = recentDates.get(sumCount - 1);

        Map<String, Double> prevCloseMap = new HashMap<>();
        if (sumCount == 1 && recentDates.size() >= 2) {
            String prevDate = recentDates.get(1);
            List<Map<String, Object>> prevRows = jdbcTemplate.queryForList(
                    "SELECT stock_code, close_price FROM daily_stock_investor WHERE bsop_date = ? AND close_price > 0",
                    prevDate);
            for (Map<String, Object> pr : prevRows) {
                prevCloseMap.put(String.valueOf(pr.get("stock_code")), toDouble(pr.get("close_price")));
            }
        }

        List<Map<String, Object>> raw = jdbcTemplate.queryForList(
                "SELECT d.stock_code AS stockCode, COALESCE(m.stock_name, d.stock_code) AS stockName, " +
                "  COALESCE(m.industry_name, '-') AS industryName, " +
                "  SUM(d.foreign_net_buy * d.close_price) / 100000000.0 AS fBil, " +
                "  SUM(d.institution_net_buy * d.close_price) / 100000000.0 AS iBil, " +
                "  SUM(d.individual_net_buy * d.close_price) / 100000000.0 AS pBil, " +
                "  SUBSTRING_INDEX(GROUP_CONCAT(d.close_price ORDER BY d.bsop_date ASC), ',', 1) AS firstClose, " +
                "  SUBSTRING_INDEX(GROUP_CONCAT(d.close_price ORDER BY d.bsop_date DESC), ',', 1) AS lastClose " +
                "FROM daily_stock_investor d " +
                "LEFT JOIN stock_master m ON d.stock_code COLLATE utf8mb4_unicode_ci = m.stock_code COLLATE utf8mb4_unicode_ci " +
                "WHERE d.bsop_date >= ? AND d.bsop_date <= ? AND d.close_price > 0 " +
                "GROUP BY d.stock_code, m.stock_name, m.industry_name",
                startDate, endDate);

        List<Map<String, Object>> dualBuy = new ArrayList<>();
        List<Map<String, Object>> retailTrap = new ArrayList<>();

        for (Map<String, Object> r : raw) {
            String code = String.valueOf(r.get("stockCode"));
            double f = toDouble(r.get("fBil"));
            double i = toDouble(r.get("iBil"));
            double p = toDouble(r.get("pBil"));
            double smart = f + i;
            double fc = (sumCount == 1 && prevCloseMap.containsKey(code))
                    ? prevCloseMap.get(code)
                    : toDouble(r.get("firstClose"));
            double lc = toDouble(r.get("lastClose"));
            double retPct = fc > 0 ? round2(((lc - fc) / fc) * 100.0) : 0.0;

            Map<String, Object> item = new LinkedHashMap<>();
            item.put("stockCode", code);
            item.put("stockName", r.get("stockName"));
            item.put("industryName", r.get("industryName"));
            item.put("closePrice", lc);
            item.put("retPct", retPct);
            item.put("foreignBil", round1(f));
            item.put("instBil", round1(i));
            item.put("smartBil", round1(smart));
            item.put("indivBil", round1(p));

            if (f > 0 && i > 0 && p < 0) {
                dualBuy.add(item);
            } else if (p > 0 && smart < 0) {
                retailTrap.add(item);
            }
        }

        dualBuy.sort((a, b) -> Double.compare(toDouble(b.get("smartBil")), toDouble(a.get("smartBil"))));
        retailTrap.sort((a, b) -> Double.compare(toDouble(b.get("indivBil")), toDouble(a.get("indivBil"))));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("days", sumCount);
        res.put("startDate", startDate);
        res.put("endDate", endDate);
        res.put("dualBuy", dualBuy.size() > maxRows ? dualBuy.subList(0, maxRows) : dualBuy);
        res.put("retailTrap", retailTrap.size() > maxRows ? retailTrap.subList(0, maxRows) : retailTrap);
        return res;
    }

    /**
     * [v57.3] 10) 장중 추천 이력 조회 (ai_next_leaders_history append-only)
     */
    @GetMapping("/leader-history")
    public Map<String, Object> getLeaderHistory(
            Authentication authentication,
            @RequestParam(required = false, defaultValue = "") String runAt,
            @RequestParam(defaultValue = "30") int limit) {
        validateAdmin(authentication);
        int maxRows = Math.max(5, Math.min(100, limit));
        try {
            List<Map<String, Object>> runs = jdbcTemplate.queryForList(
                    "SELECT DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') AS runAt, " +
                    "  COUNT(*) AS cnt, " +
                    "  MAX(model_version) AS modelVersion, " +
                    "  MAX(weight_lstm) AS wLstm, MAX(weight_tcn) AS wTcn, " +
                    "  MAX(weight_patchtst) AS wPatch, MAX(weight_xgb) AS wXgb, " +
                    "  MAX(weight_algo) AS wAlgo, MAX(weight_ai) AS wAi, MAX(weight_smart) AS wSmart " +
                    "FROM ai_next_leaders_history " +
                    "GROUP BY run_at ORDER BY run_at DESC LIMIT 60");
            if (runs.isEmpty()) {
                return Map.of("runs", Collections.emptyList(), "selectedRunAt", "", "items", Collections.emptyList());
            }
            String target = (runAt != null && !runAt.isBlank()) ? runAt.trim() : String.valueOf(runs.get(0).get("runAt"));
            Map<String, Object> selectedRun = runs.get(0);
            for (Map<String, Object> r : runs) {
                if (target.equals(String.valueOf(r.get("runAt")))) {
                    selectedRun = r;
                    break;
                }
            }
            List<Map<String, Object>> items = loadHistoryRunWithT3(target, maxRows);
            Map<String, Object> evalSummary = buildEvalSummary(items);
            Map<String, Object> modelHealth = buildModelHealth(selectedRun, items);
            Map<String, Object> res = new LinkedHashMap<>();
            res.put("runs", runs);
            res.put("selectedRunAt", target);
            res.put("evalSummary", evalSummary);
            res.put("modelHealth", modelHealth);
            res.put("items", items);
            return res;
        } catch (Exception e) {
            return Map.of("runs", Collections.emptyList(), "selectedRunAt", "", "items", Collections.emptyList(), "notice", "첫 실행 이후 이력이 생성됩니다.");
        }
    }

    private Map<String, Object> buildModelHealth(Map<String, Object> latestRun, List<Map<String, Object>> items) {
        Map<String, Object> h = new LinkedHashMap<>();
        String mv = String.valueOf(latestRun.getOrDefault("modelVersion", ""));
        int flatCnt = 0;
        for (Map<String, Object> it : items) {
            double l = toDouble(it.get("lstmScore"));
            double t = toDouble(it.get("tcnScore"));
            double p = toDouble(it.get("patchScore"));
            double x = toDouble(it.get("xgbScore"));
            if (Math.abs(l - t) < 0.01 && Math.abs(t - p) < 0.01 && Math.abs(p - x) < 0.01) {
                flatCnt++;
            }
        }
        boolean flatWarn = items.size() >= 3 && flatCnt * 2 >= items.size();
        String recentErr = "";
        try {
            List<Map<String, Object>> errs = jdbcTemplate.queryForList(
                    "SELECT message FROM collector_logs " +
                    "WHERE log_level = 'ERROR' AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR) " +
                    "  AND (message LIKE '%AI모델장애%' OR message LIKE '%AI모델경고%') " +
                    "ORDER BY id DESC LIMIT 1");
            if (!errs.isEmpty()) {
                recentErr = String.valueOf(errs.get(0).getOrDefault("message", ""));
            }
        } catch (Exception ignored) {}
        boolean ok = !flatWarn && recentErr.isEmpty();
        h.put("ok", ok);
        h.put("modelVersion", mv);
        h.put("flatCount", flatCnt);
        h.put("totalCount", items.size());
        h.put("flatModelWarning", flatWarn);
        h.put("recentError", recentErr);
        return h;
    }

    /**
     * [v57.4] 11) 추천 리플레이 (두 회차 TOP 10 신규 진입·이탈, 순위/점수 변화, T+3 확정 종가 비교)
     */
    @GetMapping("/leader-replay")
    public Map<String, Object> getLeaderReplay(
            Authentication authentication,
            @RequestParam String runA,
            @RequestParam String runB) {
        validateAdmin(authentication);
        try {
            List<Map<String, Object>> listA = loadHistoryRunWithT3(runA.trim(), 50);
            List<Map<String, Object>> listB = loadHistoryRunWithT3(runB.trim(), 50);

            Map<String, Map<String, Object>> mapA = new LinkedHashMap<>();
            for (Map<String, Object> x : listA) mapA.put(String.valueOf(x.get("stockCode")), x);
            Map<String, Map<String, Object>> mapB = new LinkedHashMap<>();
            for (Map<String, Object> x : listB) mapB.put(String.valueOf(x.get("stockCode")), x);

            Set<String> top10A = new LinkedHashSet<>();
            for (Map<String, Object> x : listA) if ("Y".equals(String.valueOf(x.get("isTop10")))) top10A.add(String.valueOf(x.get("stockCode")));
            Set<String> top10B = new LinkedHashSet<>();
            for (Map<String, Object> x : listB) if ("Y".equals(String.valueOf(x.get("isTop10")))) top10B.add(String.valueOf(x.get("stockCode")));

            List<Map<String, Object>> entered = new ArrayList<>();
            for (String c : top10B) {
                if (!top10A.contains(c)) {
                    Map<String, Object> b = mapB.get(c);
                    entered.add(Map.of("stockCode", c, "stockName", b.get("stockName"), "rankB", b.get("rankNo"), "totalB", b.get("totalScore")));
                }
            }
            List<Map<String, Object>> dropped = new ArrayList<>();
            for (String c : top10A) {
                if (!top10B.contains(c)) {
                    Map<String, Object> a = mapA.get(c);
                    dropped.add(Map.of("stockCode", c, "stockName", a.get("stockName"), "rankA", a.get("rankNo"), "totalA", a.get("totalScore")));
                }
            }

            Set<String> allCodes = new LinkedHashSet<>();
            allCodes.addAll(mapB.keySet());
            allCodes.addAll(mapA.keySet());

            List<Map<String, Object>> compared = new ArrayList<>();
            for (String code : allCodes) {
                Map<String, Object> a = mapA.get(code);
                Map<String, Object> b = mapB.get(code);
                Map<String, Object> ref = b != null ? b : a;

                Integer rankA = a != null ? (int) toLong(a.get("rankNo")) : null;
                Integer rankB = b != null ? (int) toLong(b.get("rankNo")) : null;
                Integer rankDiff = (rankA != null && rankB != null) ? (rankA - rankB) : null;

                String status = (a != null && b != null) ? "STAY" : (b != null ? "NEW" : "OUT");
                if (top10B.contains(code) && !top10A.contains(code)) status = "ENTER_TOP10";
                else if (top10A.contains(code) && !top10B.contains(code)) status = "DROP_TOP10";

                Map<String, Object> row = new LinkedHashMap<>();
                row.put("stockCode", code);
                row.put("stockName", ref.get("stockName"));
                row.put("status", status);
                row.put("rankA", rankA);
                row.put("rankB", rankB);
                row.put("rankDiff", rankDiff);
                row.put("totalA", a != null ? round1(toDouble(a.get("totalScore"))) : null);
                row.put("totalB", b != null ? round1(toDouble(b.get("totalScore"))) : null);
                row.put("totalDiff", (a != null && b != null) ? round1(toDouble(b.get("totalScore")) - toDouble(a.get("totalScore"))) : null);
                row.put("algoDiff", (a != null && b != null) ? round1(toDouble(b.get("algoScore")) - toDouble(a.get("algoScore"))) : null);
                row.put("aiDiff", (a != null && b != null) ? round1(toDouble(b.get("ensembleScore")) - toDouble(a.get("ensembleScore"))) : null);
                row.put("smartDiff", (a != null && b != null) ? round1(toDouble(b.get("smartScore")) - toDouble(a.get("smartScore"))) : null);
                row.put("t3RetPct", b != null ? b.get("t3RetPct") : a.get("t3RetPct"));
                compared.add(row);
            }
            compared.sort((x, y) -> {
                int rx = x.get("rankB") != null ? ((Number) x.get("rankB")).intValue() : 999;
                int ry = y.get("rankB") != null ? ((Number) y.get("rankB")).intValue() : 999;
                if (rx != ry) return Integer.compare(rx, ry);
                int ax = x.get("rankA") != null ? ((Number) x.get("rankA")).intValue() : 999;
                int ay = y.get("rankA") != null ? ((Number) y.get("rankA")).intValue() : 999;
                return Integer.compare(ax, ay);
            });

            Map<String, Object> res = new LinkedHashMap<>();
            res.put("runA", runA);
            res.put("runB", runB);
            res.put("summaryA", buildEvalSummary(listA));
            res.put("summaryB", buildEvalSummary(listB));
            res.put("entered", entered);
            res.put("dropped", dropped);
            res.put("compared", compared);
            return res;
        } catch (Exception e) {
            return Map.of("entered", Collections.emptyList(), "dropped", Collections.emptyList(), "compared", Collections.emptyList(), "notice", e.getMessage());
        }
    }

    private String resolveT3ExchangeDate(String runAt) {
        String runDate = (runAt != null && runAt.length() >= 10) ? runAt.substring(0, 10) : "";
        if (!runDate.matches("\\d{4}-\\d{2}-\\d{2}")) return null;
        try {
            List<String> t3 = jdbcTemplate.queryForList(
                    "WITH RECURSIVE offsets AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM offsets WHERE n < 20) " +
                    "SELECT DATE_FORMAT(DATE_ADD(DATE(?), INTERVAL o.n DAY), '%Y%m%d') " +
                    "FROM offsets o " +
                    "WHERE DAYOFWEEK(DATE_ADD(DATE(?), INTERVAL o.n DAY)) NOT IN (1, 7) " +
                    "  AND DATE_ADD(DATE(?), INTERVAL o.n DAY) NOT IN (SELECT holiday_date FROM market_holidays) " +
                    "ORDER BY o.n ASC LIMIT 1 OFFSET 2",
                    String.class, runDate, runDate, runDate);
            return t3.isEmpty() ? null : t3.get(0);
        } catch (Exception e) {
            return null;
        }
    }

    private List<Map<String, Object>> loadHistoryRunWithT3(String runAt, int maxRows) {
        String targetDate = resolveT3ExchangeDate(runAt);
        Map<String, Double> t3PriceMap = new HashMap<>();
        if (targetDate != null) {
            List<Map<String, Object>> closes = jdbcTemplate.queryForList(
                    "SELECT stock_code, close_price FROM daily_stock_investor WHERE bsop_date = ? AND close_price > 0",
                    targetDate);
            for (Map<String, Object> c : closes) {
                t3PriceMap.put(String.valueOf(c.get("stock_code")), toDouble(c.get("close_price")));
            }
        }
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT rank_no AS rankNo, is_top10 AS isTop10, stock_code AS stockCode, stock_name AS stockName, " +
                "  total_score AS totalScore, algo_score AS algoScore, smart_money_score AS smartScore, " +
                "  ensemble_score AS ensembleScore, lstm_score AS lstmScore, tcn_score AS tcnScore, " +
                "  patchtst_score AS patchScore, xgb_score AS xgbScore, price_at_recom AS priceAtRecom, " +
                "  model_version AS modelVersion, reason " +
                "FROM ai_next_leaders_history " +
                "WHERE DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') = ? " +
                "ORDER BY rank_no ASC LIMIT ?",
                runAt, maxRows);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            Map<String, Object> item = new LinkedHashMap<>(r);
            String code = String.valueOf(r.get("stockCode"));
            double recom = toDouble(r.get("priceAtRecom"));
            Double t3Close = t3PriceMap.get(code);
            item.put("t3Date", targetDate);
            if (t3Close != null && t3Close > 0 && recom > 0) {
                double rawRet = ((t3Close - recom) / recom) * 100.0;
                item.put("t3Close", t3Close);
                item.put("t3RetPctRaw", rawRet);
                item.put("t3RetPct", round2(rawRet));
            } else {
                item.put("t3Close", null);
                item.put("t3RetPctRaw", null);
                item.put("t3RetPct", null);
            }
            out.add(item);
        }
        return out;
    }

    private Map<String, Object> buildEvalSummary(List<Map<String, Object>> items) {
        int evalCnt = 0, pendingCnt = 0, wins = 0;
        double retSum = 0.0;
        for (Map<String, Object> it : items) {
            Object r = it.get("t3RetPctRaw") != null ? it.get("t3RetPctRaw") : it.get("t3RetPct");
            if (r == null) {
                pendingCnt++;
            } else {
                double ret = toDouble(r);
                evalCnt++;
                retSum += ret;
                if (ret > 0.0) wins++;
            }
        }
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("evalCount", evalCnt);
        s.put("pendingCount", pendingCnt);
        s.put("wins", wins);
        s.put("hitRate", evalCnt > 0 ? round1((wins * 100.0) / evalCnt) : 0.0);
        s.put("avgRet", evalCnt > 0 ? round2(retSum / evalCnt) : 0.0);
        return s;
    }

    /**
     * [v57.6] 12) AI 기여도 비교: 같은 회차 내 '규칙+스마트머니' vs '현재 AI포함' TOP 10 나란히 비교
     */
    @GetMapping("/leader-ai-contrib")
    public Map<String, Object> getLeaderAiContrib(
            Authentication authentication,
            @RequestParam(required = false, defaultValue = "") String runAt) {
        validateAdmin(authentication);
        try {
            List<Map<String, Object>> runs = jdbcTemplate.queryForList(
                    "SELECT DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') AS runAt FROM ai_next_leaders_history GROUP BY run_at ORDER BY run_at DESC LIMIT 1");
            if (runs.isEmpty()) {
                return Map.of("runAt", "", "ruleTop10", Collections.emptyList(), "aiTop10", Collections.emptyList(), "lifted", Collections.emptyList(), "pushedOut", Collections.emptyList());
            }
            String target = (runAt != null && !runAt.isBlank()) ? runAt.trim() : String.valueOf(runs.get(0).get("runAt"));
            List<Map<String, Object>> pool = loadHistoryRunWithT3(target, 100);
            if (pool.isEmpty()) {
                return Map.of("runAt", target, "ruleTop10", Collections.emptyList(), "aiTop10", Collections.emptyList(), "lifted", Collections.emptyList(), "pushedOut", Collections.emptyList());
            }

            // [v57.7] 동일 원본 후보군(AI 필터 전)에서 저장된 ai_next_leaders_rule_top10 우선 사용
            List<Map<String, Object>> ruleTop10 = new ArrayList<>();
            boolean exactPreFilter = false;
            double wAlgoNorm = 0.667, wSmartNorm = 0.333;
            try {
                List<Map<String, Object>> savedRule = jdbcTemplate.queryForList(
                        "SELECT rule_rank AS ruleRank, stock_code AS stockCode, stock_name AS stockName, " +
                        "  rule_score AS ruleScore, algo_score AS algoScore, smart_money_score AS smartScore, " +
                        "  ensemble_score AS ensembleScore, total_score AS totalScore, price_at_recom AS priceAtRecom, " +
                        "  w_algo_norm AS wAlgoNorm, w_smart_norm AS wSmartNorm, model_version AS modelVersion " +
                        "FROM ai_next_leaders_rule_top10 " +
                        "WHERE DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') = ? ORDER BY rule_rank ASC LIMIT 10",
                        target);
                if (!savedRule.isEmpty()) {
                    exactPreFilter = true;
                    wAlgoNorm = toDouble(savedRule.get(0).get("wAlgoNorm"));
                    wSmartNorm = toDouble(savedRule.get(0).get("wSmartNorm"));
                    String t3Date = resolveT3ExchangeDate(target);
                    Map<String, Double> t3Map = new HashMap<>();
                    if (t3Date != null) {
                        List<Map<String, Object>> cs = jdbcTemplate.queryForList(
                                "SELECT stock_code, close_price FROM daily_stock_investor WHERE bsop_date = ? AND close_price > 0", t3Date);
                        for (Map<String, Object> c : cs) t3Map.put(String.valueOf(c.get("stock_code")), toDouble(c.get("close_price")));
                    }
                    for (Map<String, Object> sr : savedRule) {
                        Map<String, Object> row = new LinkedHashMap<>(sr);
                        Double t3Close = t3Map.get(String.valueOf(sr.get("stockCode")));
                        double recom = toDouble(sr.get("priceAtRecom"));
                        row.put("t3Date", t3Date);
                        if (t3Close != null && t3Close > 0 && recom > 0) {
                            double rawRet = ((t3Close - recom) / recom) * 100.0;
                            row.put("t3Close", t3Close);
                            row.put("t3RetPctRaw", rawRet);
                            row.put("t3RetPct", round2(rawRet));
                        } else {
                            row.put("t3Close", null);
                            row.put("t3RetPctRaw", null);
                            row.put("t3RetPct", null);
                        }
                        ruleTop10.add(row);
                    }
                }
            } catch (Exception ignored) {}

            if (!exactPreFilter) {
                // 레거시 회차 폴백: 실제 저장된 weight_algo/weight_smart 정규화 비율 적용
                try {
                    Map<String, Object> wMeta = jdbcTemplate.queryForMap(
                            "SELECT MAX(weight_algo) AS wa, MAX(weight_smart) AS ws FROM ai_next_leaders_history WHERE DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') = ?",
                            target);
                    double wa = toDouble(wMeta.get("wa")), ws = toDouble(wMeta.get("ws"));
                    if (wa + ws > 0) {
                        wAlgoNorm = wa / (wa + ws);
                        wSmartNorm = ws / (wa + ws);
                    }
                } catch (Exception ignored) {}
                List<Map<String, Object>> byRule = new ArrayList<>();
                for (Map<String, Object> p : pool) {
                    Map<String, Object> copy = new LinkedHashMap<>(p);
                    double ruleScore = toDouble(p.get("algoScore")) * wAlgoNorm + toDouble(p.get("smartScore")) * wSmartNorm;
                    copy.put("ruleScore", round1(ruleScore));
                    byRule.add(copy);
                }
                byRule.sort((a, b) -> Double.compare(toDouble(b.get("ruleScore")), toDouble(a.get("ruleScore"))));
                for (int i = 0; i < byRule.size(); i++) byRule.get(i).put("ruleRank", i + 1);
                ruleTop10 = byRule.subList(0, Math.min(10, byRule.size()));
            }

            // [v59.8] 저장된 is_top10='Y'만 조회 (전부 'N'인 보유 전용 회차는 빈 추천 유지, flag 자체가 없는 구형 회차만 폴백)
            List<Map<String, Object>> aiTop10 = new ArrayList<>();
            boolean hasAnyFlag = false;
            for (Map<String, Object> p : pool) {
                Object flag = p.get("isTop10");
                if (flag != null && !String.valueOf(flag).isBlank()) {
                    hasAnyFlag = true;
                    if ("Y".equalsIgnoreCase(String.valueOf(flag))) {
                        aiTop10.add(p);
                    }
                }
            }
            if (!hasAnyFlag) {
                aiTop10 = new ArrayList<>(pool);
            }
            aiTop10.sort((a, b) -> Integer.compare((int) toLong(a.get("rankNo")), (int) toLong(b.get("rankNo"))));
            aiTop10 = aiTop10.subList(0, Math.min(10, aiTop10.size()));

            Set<String> ruleCodes = new LinkedHashSet<>();
            for (Map<String, Object> r : ruleTop10) ruleCodes.add(String.valueOf(r.get("stockCode")));
            Set<String> aiCodes = new LinkedHashSet<>();
            for (Map<String, Object> a : aiTop10) aiCodes.add(String.valueOf(a.get("stockCode")));

            List<Map<String, Object>> lifted = new ArrayList<>();
            for (Map<String, Object> a : aiTop10) {
                if (!ruleCodes.contains(String.valueOf(a.get("stockCode")))) lifted.add(a);
            }
            List<Map<String, Object>> pushedOut = new ArrayList<>();
            for (Map<String, Object> r : ruleTop10) {
                if (!aiCodes.contains(String.valueOf(r.get("stockCode")))) pushedOut.add(r);
            }

            Map<String, Object> res = new LinkedHashMap<>();
            res.put("runAt", target);
            res.put("poolSize", pool.size());
            res.put("exactPreFilter", exactPreFilter);
            res.put("wAlgoNormPct", round1(wAlgoNorm * 100.0));
            res.put("wSmartNormPct", round1(wSmartNorm * 100.0));
            res.put("ruleTop10", ruleTop10);
            res.put("aiTop10", aiTop10);
            res.put("lifted", lifted);
            res.put("pushedOut", pushedOut);
            res.put("liftedSummary", buildEvalSummary(lifted));
            res.put("pushedSummary", buildEvalSummary(pushedOut));
            res.put("rollingSummary", buildRollingContribSummary());
            return res;
        } catch (Exception e) {
            return Map.of("runAt", "", "ruleTop10", Collections.emptyList(), "aiTop10", Collections.emptyList(), "lifted", Collections.emptyList(), "pushedOut", Collections.emptyList());
        }
    }

    private Map<String, Object> buildRollingContribSummary() {
        Map<String, Object> s = new LinkedHashMap<>();
        try {
            List<Map<String, Object>> recentRuns = jdbcTemplate.queryForList(
                    "SELECT DISTINCT DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') AS runAt " +
                    "FROM ai_next_leaders_rule_top10 " +
                    "WHERE run_at >= DATE_SUB(CURDATE(), INTERVAL 35 DAY) " +
                    "ORDER BY run_at DESC LIMIT 60");
            int sampleRuns = recentRuns.size();
            int gradedRuleCnt = 0, gradedAiCnt = 0, gradedRuns = 0;
            double pairedRuleAvgSum = 0.0, pairedAiAvgSum = 0.0;
            Map<String, Map<String, Double>> closeCache = new HashMap<>();

            for (Map<String, Object> rr : recentRuns) {
                String rAt = String.valueOf(rr.get("runAt"));
                String t3Date = resolveT3ExchangeDate(rAt);
                if (t3Date == null) continue;
                Map<String, Double> cMap = closeCache.computeIfAbsent(t3Date, dt -> {
                    Map<String, Double> m = new HashMap<>();
                    List<Map<String, Object>> cs = jdbcTemplate.queryForList(
                            "SELECT stock_code, close_price FROM daily_stock_investor WHERE bsop_date = ? AND close_price > 0", dt);
                    for (Map<String, Object> c : cs) m.put(String.valueOf(c.get("stock_code")), toDouble(c.get("close_price")));
                    return m;
                });
                if (cMap.isEmpty()) continue;
                List<Map<String, Object>> rRows = jdbcTemplate.queryForList(
                        "SELECT stock_code, price_at_recom FROM ai_next_leaders_rule_top10 " +
                        "WHERE DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') = ? AND COALESCE(model_version, '') <> 'RULE_ONLY_AI_DOWN'", rAt);
                List<Map<String, Object>> aRows = jdbcTemplate.queryForList(
                        "SELECT stock_code, price_at_recom FROM ai_next_leaders_history " +
                        "WHERE DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') = ? AND is_top10 = 'Y' AND COALESCE(model_version, '') <> 'RULE_ONLY_AI_DOWN'", rAt);
                if (rRows.isEmpty() || aRows.isEmpty()) continue;
                int runRCnt = 0, runACnt = 0;
                double runRSum = 0.0, runASum = 0.0;
                for (Map<String, Object> row : rRows) {
                    Double cl = cMap.get(String.valueOf(row.get("stock_code")));
                    double recom = toDouble(row.get("price_at_recom"));
                    if (cl != null && cl > 0 && recom > 0) {
                        runRSum += ((cl - recom) / recom) * 100.0;
                        runRCnt++;
                    }
                }
                for (Map<String, Object> row : aRows) {
                    Double cl = cMap.get(String.valueOf(row.get("stock_code")));
                    double recom = toDouble(row.get("price_at_recom"));
                    if (cl != null && cl > 0 && recom > 0) {
                        runASum += ((cl - recom) / recom) * 100.0;
                        runACnt++;
                    }
                }
                // [v60.1] Top 10 전략 간 공정 비교: 양쪽 모두 10종목 전체 채점된 회차만 집계
                if (rRows.size() == 10 && aRows.size() == 10 && runRCnt == 10 && runACnt == 10) {
                    pairedRuleAvgSum += (runRSum / runRCnt);
                    pairedAiAvgSum += (runASum / runACnt);
                    gradedRuleCnt += runRCnt;
                    gradedAiCnt += runACnt;
                    gradedRuns++;
                }
            }
            s.put("sampleRuns", sampleRuns);
            s.put("gradedRuns", gradedRuns);
            s.put("gradedRuleCount", gradedRuleCnt);
            s.put("gradedAiCount", gradedAiCnt);
            if (gradedRuns > 0) {
                double rAvg = pairedRuleAvgSum / gradedRuns;
                double aAvg = pairedAiAvgSum / gradedRuns;
                s.put("ruleAvgRet", round2(rAvg));
                s.put("aiAvgRet", round2(aAvg));
                s.put("diffPct", round2(aAvg - rAvg));
            } else {
                s.put("ruleAvgRet", null);
                s.put("aiAvgRet", null);
                s.put("diffPct", null);
            }
        } catch (Exception e) {
            s.put("sampleRuns", 0);
            s.put("gradedRuns", 0);
        }
        return s;
    }

    private double avgClose(List<Map<String, Object>> rows, int from, int to) {
        double sum = 0.0;
        int cnt = 0;
        for (int i = Math.max(0, from); i < Math.min(rows.size(), to); i++) {
            sum += toDouble(rows.get(i).get("close_price"));
            cnt++;
        }
        return cnt > 0 ? sum / cnt : 0.0;
    }

    private double avgVol(List<Map<String, Object>> rows, int from, int to) {
        double sum = 0.0;
        int cnt = 0;
        for (int i = Math.max(0, from); i < Math.min(rows.size(), to); i++) {
            sum += toDouble(rows.get(i).get("volume"));
            cnt++;
        }
        return cnt > 0 ? sum / cnt : 0.0;
    }

    /**
     * [v62.0] 오늘의 AI 운영 현황 (회차별 수집/배치/모델버전/유효추론/추천수/블랙박스/KIS 보류사유 + 재학습·승격 이력)
     */
    @GetMapping("/ai-ops-status")
    public Map<String, Object> getAiOpsStatus(
            @RequestParam(required = false) String date,
            Authentication authentication) {
        validateAdmin(authentication);
        String todayKst = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).toString();
        String targetDate = (date != null && date.matches("\\d{4}-\\d{2}-\\d{2}")) ? date : todayKst;
        String latestRunDate = null;
        try {
            latestRunDate = jdbcTemplate.queryForObject(
                    "SELECT MAX(run_date) FROM ai_next_leaders_run_log", String.class);
        } catch (Exception ignored) {}
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("date", targetDate);
        res.put("latestRunDate", latestRunDate != null ? latestRunDate : "");

        // 1. 블랙박스 최신 실행 상태 (일반 시장 분석 [분석오류]와 구분)
        Map<String, Object> blackbox = new LinkedHashMap<>();
        try {
            List<Map<String, Object>> bbRows = jdbcTemplate.queryForList(
                    "SELECT log_level, message, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS createdAt " +
                    "FROM collector_logs " +
                    "WHERE DATE(created_at) = ? AND (message LIKE '%[지능완료] AI 관제탑%' OR message LIKE '%[분석오류] 블랙박스%') " +
                    "ORDER BY created_at DESC LIMIT 1",
                    targetDate);
            if (!bbRows.isEmpty()) blackbox.putAll(bbRows.get(0));
        } catch (Exception ignored) {}
        res.put("blackbox", blackbox);

        // 2. 최신 완료 수집 배치
        Map<String, Object> latestBatch = new LinkedHashMap<>();
        try {
            List<Map<String, Object>> bRows = jdbcTemplate.queryForList(
                    "SELECT batch_id AS batchId, status, total_saved AS totalSaved, " +
                    "DATE_FORMAT(started_at, '%H:%i:%s') AS startedAt, " +
                    "DATE_FORMAT(finished_at, '%H:%i:%s') AS finishedAt " +
                    "FROM stock_intraday_batch_log " +
                    "WHERE batch_date = ? ORDER BY started_at DESC LIMIT 1",
                    targetDate);
            if (!bRows.isEmpty()) latestBatch.putAll(bRows.get(0));
        } catch (Exception ignored) {}
        res.put("latestBatch", latestBatch);

        // 3. KIS 모의투자 매수 보류 / 최근 자동 실행 사유
        Map<String, Object> kisStatus = new LinkedHashMap<>();
        try {
            List<Map<String, Object>> kRows = jdbcTemplate.queryForList(
                    "SELECT action_summary AS title, market_summary AS detail, " +
                    "DATE_FORMAT(created_at, '%H:%i:%s') AS loggedAt " +
                    "FROM ai_paper_logs " +
                    "WHERE usr_id = 'KIS_VTS' AND DATE(created_at) = ? " +
                    "ORDER BY id DESC LIMIT 3",
                    targetDate);
            kisStatus.put("recentLogs", kRows);
        } catch (Exception ignored) {
            kisStatus.put("recentLogs", Collections.emptyList());
        }
        try {
            List<Map<String, Object>> holdRows = jdbcTemplate.queryForList(
                    "SELECT action_summary AS title, market_summary AS detail, " +
                    "DATE_FORMAT(created_at, '%H:%i:%s') AS loggedAt " +
                    "FROM ai_paper_logs " +
                    "WHERE usr_id = 'KIS_VTS' AND DATE(created_at) = ? " +
                    "AND (action_summary LIKE '%보류%' OR action_summary LIKE '%중단%' OR action_summary LIKE '%관망%' " +
                    "     OR market_summary LIKE '%보류%' OR market_summary LIKE '%중단%' OR market_summary LIKE '%관망%') " +
                    "ORDER BY id DESC LIMIT 1",
                    targetDate);
            if (!holdRows.isEmpty()) kisStatus.put("holdReason", holdRows.get(0));
        } catch (Exception ignored) {}
        res.put("kisStatus", kisStatus);

        // 4. 회차별 AI 실행 현황 (PRE_0700 / OPEN_0940 / MID_1130 / AFT_1400)
        List<String[]> slotDefs = List.of(
                new String[]{"PRE_0700", "07:00"},
                new String[]{"OPEN_0940", "09:40 (관측)"},
                new String[]{"MID_1130", "11:30"},
                new String[]{"AFT_1400", "14:00"}
        );
        Map<String, Map<String, Object>> runBySlot = new HashMap<>();
        try {
            List<Map<String, Object>> rRows = jdbcTemplate.queryForList(
                    "SELECT r.slot, r.status, r.saved_count AS savedCount, " +
                    "DATE_FORMAT(r.ran_at, '%H:%i:%s') AS ranAt, " +
                    "DATE_FORMAT(r.ran_at, '%Y-%m-%d %H:%i:%s') AS fullRanAt, " +
                    "r.source_batch_id AS sourceBatchId, r.model_version AS modelVersion, " +
                    "r.valid_infer_cnt AS validInferCnt, " +
                    "DATE_FORMAT(b.finished_at, '%H:%i:%s') AS batchFinishedAt, " +
                    "b.total_saved AS batchSaved, b.status AS batchStatus " +
                    "FROM ai_next_leaders_run_log r " +
                    "LEFT JOIN stock_intraday_batch_log b ON b.batch_id = r.source_batch_id " +
                    "WHERE r.run_date = ?",
                    targetDate);
            for (Map<String, Object> rr : rRows) {
                runBySlot.put(String.valueOf(rr.get("slot")), new LinkedHashMap<>(rr));
            }
        } catch (Exception ignored) {
            // 신규 컬럼(source_batch_id/model_version/valid_infer_cnt) 미적용 환경 폴백
            try {
                List<Map<String, Object>> rRows = jdbcTemplate.queryForList(
                        "SELECT slot, status, saved_count AS savedCount, " +
                        "DATE_FORMAT(ran_at, '%H:%i:%s') AS ranAt, " +
                        "DATE_FORMAT(ran_at, '%Y-%m-%d %H:%i:%s') AS fullRanAt " +
                        "FROM ai_next_leaders_run_log WHERE run_date = ?",
                        targetDate);
                for (Map<String, Object> rr : rRows) {
                    runBySlot.put(String.valueOf(rr.get("slot")), new LinkedHashMap<>(rr));
                }
            } catch (Exception ignored2) {}
        }

        List<Map<String, Object>> slots = new ArrayList<>();
        for (String[] def : slotDefs) {
            String key = def[0];
            String label = def[1];
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("slot", key);
            row.put("label", label);
            Map<String, Object> found = runBySlot.get(key);
            if (found != null) {
                row.putAll(found);
                String fullRanAt = found.get("fullRanAt") != null ? String.valueOf(found.get("fullRanAt")) : "";
                if (!fullRanAt.isEmpty() && (row.get("modelVersion") == null || row.get("validInferCnt") == null)) {
                    try {
                        Map<String, Object> histMeta = jdbcTemplate.queryForMap(
                                "SELECT MAX(model_version) AS modelVersion, " +
                                "MAX(source_batch_id) AS sourceBatchId, " +
                                "CASE WHEN SUM(CASE WHEN ok_flags IS NOT NULL THEN 1 ELSE 0 END) = 0 THEN NULL " +
                                "     ELSE SUM(CASE WHEN ok_flags IS NOT NULL AND ok_flags <> '0000' THEN 1 ELSE 0 END) END AS validInferCnt " +
                                "FROM ai_next_leaders_history " +
                                "WHERE DATE_FORMAT(run_at, '%Y-%m-%d %H:%i:%s') = ?",
                                fullRanAt);
                        if (row.get("modelVersion") == null) row.put("modelVersion", histMeta.get("modelVersion"));
                        if (row.get("sourceBatchId") == null) row.put("sourceBatchId", histMeta.get("sourceBatchId"));
                        if (row.get("validInferCnt") == null) row.put("validInferCnt", histMeta.get("validInferCnt"));
                    } catch (Exception ignored) {}
                }
            } else {
                row.put("status", "NOT_RUN");
                row.put("savedCount", 0);
            }
            slots.add(row);
        }
        res.put("slots", slots);

        // 5. 재학습·승격 이력 (최근 15건)
        List<Map<String, Object>> promotions = Collections.emptyList();
        try {
            promotions = jdbcTemplate.queryForList(
                    "SELECT id, DATE_FORMAT(ran_at, '%Y-%m-%d %H:%i') AS ranAt, " +
                    "candidate_version AS candidateVersion, live_version AS liveVersion, " +
                    "gate_start_date AS gateStartDate, gate_end_date AS gateEndDate, " +
                    "paired_days AS pairedDays, ic_new AS icNew, ic_live AS icLive, " +
                    "ai_top10_new AS aiTop10New, ai_top10_old AS aiTop10Old, " +
                    "qas_top10_new AS qasTop10New, qas_top10_old AS qasTop10Old, " +
                    "valid_ratio AS validRatio, decision, reason " +
                    "FROM ai_model_promotion_history ORDER BY id DESC LIMIT 15");
        } catch (Exception ignored) {}
        res.put("promotions", promotions);
        return res;
    }

    private double toDouble(Object v) {
        if (v == null) return 0.0;
        if (v instanceof Number n) return n.doubleValue();
        try { return Double.parseDouble(String.valueOf(v).replace(",", "")); } catch (Exception e) { return 0.0; }
    }

    private long toLong(Object v) {
        if (v == null) return 0L;
        if (v instanceof Number n) return n.longValue();
        try { return Long.parseLong(String.valueOf(v).replace(",", "")); } catch (Exception e) { return 0L; }
    }

    private double round1(double v) { return Math.round(v * 10.0) / 10.0; }
    private double round2(double v) { return Math.round(v * 100.0) / 100.0; }
}
