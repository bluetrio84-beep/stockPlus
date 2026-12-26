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
        int limitDays = Math.max(10, Math.min(90, days));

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

        Set<String> condSet = Arrays.stream(conditions.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toSet());
        String query = q == null ? "" : q.trim().toLowerCase();
        int maxRows = Math.max(10, Math.min(300, limit));

        List<Map<String, Object>> matched = new ArrayList<>();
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
                matched.add(clean);
            }
        }

        // 기본 정렬: 거래대금 내림차순
        matched.sort((a, b) -> Double.compare(toDouble(b.get("tradeAmtBil")), toDouble(a.get("tradeAmtBil"))));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("asOfDate", screenerAsOfDate);
        res.put("universeCount", universe.size());
        res.put("totalMatched", matched.size());
        res.put("items", matched.size() > maxRows ? matched.subList(0, maxRows) : matched);
        return res;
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
