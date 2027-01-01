package com.stockPlus.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stockPlus.domain.StockMaster;
import com.stockPlus.mapper.StockMasterMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.*;

@Slf4j
@Service
@RequiredArgsConstructor
public class StockMasterService {
    private final StockMasterMapper stockMasterMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public List<StockMaster> searchStocks(String keyword) {
        return stockMasterMapper.searchStocks(keyword);
    }

    public List<StockMaster> getAllStocks(int limit, int offset) {
        return stockMasterMapper.findAllPaged(limit, offset);
    }

    public List<StockMaster> getStocksByMarket(String marketType, int limit, int offset) {
        return stockMasterMapper.findByMarketPaged(marketType, limit, offset);
    }

    public void createStock(StockMaster master) {
        // [v17.9] 종목 코드 중복 체크 로직 추가
        StockMaster existing = stockMasterMapper.findByStockCode(master.getStockCode());
        if (existing != null) {
            throw new RuntimeException("동일한 종목이 있습니다. 다른 종목코드를 넣어주세요.");
        }
        stockMasterMapper.insert(master);
    }

    public void updateStock(StockMaster master) {
        stockMasterMapper.update(master);
    }

    public void deleteStock(String stockCode) {
        stockMasterMapper.delete(stockCode);
    }

    public int countAll() {
        return stockMasterMapper.countAll();
    }

    public int countByMarket(String marketType) {
        return stockMasterMapper.countByMarket(marketType);
    }

    /**
     * 네이버 증권 전종목 시가총액 API(KOSPI/KOSDAQ)를 스캔하여
     * stock_master에 없는 신규 상장종목을 자동으로 밀어넣습니다. (ETF/ETN 제외)
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> syncListedStocksFromNaver() {
        int totalScanned = 0;
        int insertedCount = 0;
        int skippedCount = 0;
        List<String> newStocks = new ArrayList<>();

        for (String market : List.of("KOSPI", "KOSDAQ")) {
            for (int page = 1; page <= 30; page++) {
                try {
                    String apiUrl = "https://m.stock.naver.com/api/stocks/marketValue/" + market + "?page=" + page + "&pageSize=100";
                    HttpURLConnection conn = (HttpURLConnection) new URL(apiUrl).openConnection();
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);

                    if (conn.getResponseCode() != 200) break;

                    Map<String, Object> resp;
                    try (InputStream is = conn.getInputStream()) {
                        resp = objectMapper.readValue(is, Map.class);
                    }

                    List<Map<String, Object>> stocks = (List<Map<String, Object>>) resp.get("stocks");
                    if (stocks == null || stocks.isEmpty()) break;

                    for (Map<String, Object> s : stocks) {
                        String code = String.valueOf(s.getOrDefault("itemCode", "")).trim().toUpperCase();
                        String name = String.valueOf(s.getOrDefault("stockName", "")).trim();
                        String endType = String.valueOf(s.getOrDefault("stockEndType", "")).toLowerCase();

                        if (!code.matches("[0-9A-Z]{6}") || name.isEmpty()) continue;
                        if (!"stock".equals(endType) || name.contains("ETF") || name.contains("ETN")) {
                            continue;
                        }

                        long mcap = 0L;
                        String mcapRaw = String.valueOf(s.getOrDefault("marketValue", "0")).replace(",", "").trim();
                        if (!mcapRaw.isEmpty() && !mcapRaw.equals("-") && !mcapRaw.equals("null")) {
                            try {
                                mcap = Long.parseLong(mcapRaw);
                            } catch (Exception ignored) {}
                        }

                        totalScanned++;
                        StockMaster existing = stockMasterMapper.findByStockCode(code);
                        if (existing == null) {
                            StockMaster master = new StockMaster();
                            master.setStockCode(code);
                            master.setStockName(name);
                            master.setExchangeCode("J");
                            master.setMarketType(market);
                            master.setMarketCap(mcap);
                            stockMasterMapper.insert(master);
                            insertedCount++;
                            if (newStocks.size() < 20) {
                                newStocks.add(name + "(" + code + ")");
                            }
                        } else {
                            if (mcap > 0 && (existing.getMarketCap() == null || existing.getMarketCap() == 0L)) {
                                stockMasterMapper.updateMarketCap(code, mcap);
                            }
                            skippedCount++;
                        }
                    }

                    if (stocks.size() < 100) break;
                } catch (Exception e) {
                    log.warn("Sync listed stocks error for {} page {}: {}", market, page, e.getMessage());
                    break;
                }
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("totalScanned", totalScanned);
        result.put("insertedCount", insertedCount);
        result.put("skippedCount", skippedCount);
        result.put("newStocks", newStocks);
        return result;
    }

    /**
     * 네이버 시가총액(marketValue, 억원) 기준으로 stock_master.market_cap을 즉시 보충/갱신합니다. (KIS 쿼터 0회)
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> backfillMarketCapsFromNaver() {
        int totalScanned = 0;
        int updatedCount = 0;
        for (String market : List.of("KOSPI", "KOSDAQ")) {
            for (int page = 1; page <= 30; page++) {
                try {
                    String apiUrl = "https://m.stock.naver.com/api/stocks/marketValue/" + market + "?page=" + page + "&pageSize=100";
                    HttpURLConnection conn = (HttpURLConnection) new URL(apiUrl).openConnection();
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    if (conn.getResponseCode() != 200) break;

                    Map<String, Object> resp;
                    try (InputStream is = conn.getInputStream()) {
                        resp = objectMapper.readValue(is, Map.class);
                    }
                    List<Map<String, Object>> stocks = (List<Map<String, Object>>) resp.get("stocks");
                    if (stocks == null || stocks.isEmpty()) break;

                    for (Map<String, Object> s : stocks) {
                        String code = String.valueOf(s.getOrDefault("itemCode", "")).trim().toUpperCase();
                        String endType = String.valueOf(s.getOrDefault("stockEndType", "")).toLowerCase();
                        if (!code.matches("[0-9A-Z]{6}") || !"stock".equals(endType)) continue;
                        String mcapRaw = String.valueOf(s.getOrDefault("marketValue", "0")).replace(",", "").trim();
                        if (mcapRaw.isEmpty() || "-".equals(mcapRaw) || "null".equals(mcapRaw)) continue;
                        long mcap;
                        try {
                            mcap = Long.parseLong(mcapRaw);
                        } catch (Exception ignored) {
                            continue;
                        }
                        if (mcap <= 0L) continue;
                        totalScanned++;
                        StockMaster existing = stockMasterMapper.findByStockCode(code);
                        if (existing != null) {
                            stockMasterMapper.updateMarketCap(code, mcap);
                            updatedCount++;
                        }
                    }
                    if (stocks.size() < 100) break;
                } catch (Exception e) {
                    log.warn("Backfill marketCap error for {} page {}: {}", market, page, e.getMessage());
                    break;
                }
            }
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("totalScanned", totalScanned);
        result.put("updatedCount", updatedCount);
        return result;
    }
}
