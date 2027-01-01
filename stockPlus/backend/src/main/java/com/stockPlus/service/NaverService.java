package com.stockPlus.service;

import com.stockPlus.domain.NewsItem;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.reactive.function.client.WebClient;

import java.time.LocalDateTime;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 네이버 검색 API(뉴스)를 연동하여 뉴스 데이터를 조회하는 서비스입니다.
 * 키워드 기반으로 뉴스를 검색하고, 결과를 파싱하여 제공합니다.
 */
@Service
@RequiredArgsConstructor
public class NaverService {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(NaverService.class);

    @Value("${naver.api.client-id}")
    private String clientId; // 네이버 API 클라이언트 ID

    @Value("${naver.api.client-secret}")
    private String clientSecret; // 네이버 API 클라이언트 시크릿

    private final WebClient.Builder webClientBuilder;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private volatile List<Map<String, Object>> cachedMainNews = Collections.emptyList();
    private volatile long mainNewsCachedAtMs = 0L;
    private volatile List<Map<String, Object>> cachedRealEstateNews = Collections.emptyList();
    private volatile long realEstateNewsCachedAtMs = 0L;
    private volatile List<Map<String, Object>> cachedDisclosures = Collections.emptyList();
    private volatile long disclosuresCachedAtMs = 0L;
    private final java.util.concurrent.ConcurrentHashMap<String, java.util.Map.Entry<Long, List<Map<String, Object>>>> stockDisclosureCache = new java.util.concurrent.ConcurrentHashMap<>();
    private volatile Map<String, Object> cachedEtfList = Collections.emptyMap();
    private volatile long etfListCachedAtMs = 0L;
    private final java.util.concurrent.ConcurrentHashMap<String, java.util.Map.Entry<Long, Map<String, Object>>> etfRankingCache = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.concurrent.ConcurrentHashMap<String, java.util.Map.Entry<Long, Map<String, Object>>> etfDetailCache = new java.util.concurrent.ConcurrentHashMap<>();
    private static final long MAIN_NEWS_CACHE_TTL_MS = 5 * 60 * 1000L;

    /**
     * 네이버 공개 API 인메모리 캐시(뉴스·공시·ETF 목록/랭킹/상세)를 즉시 비웁니다.
     */
    public Map<String, Object> clearCaches() {
        int disclosureEntries = stockDisclosureCache.size();
        int rankingEntries = etfRankingCache.size();
        int detailEntries = etfDetailCache.size();

        cachedMainNews = Collections.emptyList();
        mainNewsCachedAtMs = 0L;
        cachedRealEstateNews = Collections.emptyList();
        realEstateNewsCachedAtMs = 0L;
        cachedDisclosures = Collections.emptyList();
        disclosuresCachedAtMs = 0L;
        stockDisclosureCache.clear();
        cachedEtfList = Collections.emptyMap();
        etfListCachedAtMs = 0L;
        etfRankingCache.clear();
        etfDetailCache.clear();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("clearedDisclosureEntries", disclosureEntries);
        out.put("clearedEtfRankingEntries", rankingEntries);
        out.put("clearedEtfDetailEntries", detailEntries);
        out.put("status", "OK");
        return out;
    }

    // 네이버 뉴스 pubDate 포맷 예시: "Tue, 04 Feb 2026 14:30:00 +0900" (RFC 1123)
    private static final DateTimeFormatter PUB_DATE_FORMATTER = DateTimeFormatter.RFC_1123_DATE_TIME;

    /**
     * 특정 검색어로 네이버 뉴스를 검색하고 NewsItem 객체 리스트로 변환하여 반환합니다.
     * @param query 검색어
     * @return 뉴스 아이템 리스트
     */
    public List<NewsItem> searchNewsItems(String query) {
        List<NewsItem> newsItems = new ArrayList<>();
        try {
            WebClient webClient = webClientBuilder.build();
            
            // 네이버 뉴스 검색 API 호출
            String response = webClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .scheme("https")
                            .host("openapi.naver.com")
                            .path("/v1/search/news.json")
                            .queryParam("query", query)
                            .queryParam("display", 10) // 검색 결과 출력 건수
                            .queryParam("sort", "date") // 날짜순 정렬
                            .build())
                    .header("X-Naver-Client-Id", clientId)
                    .header("X-Naver-Client-Secret", clientSecret)
                    .retrieve()
                    .onStatus(org.springframework.http.HttpStatus.TOO_MANY_REQUESTS::equals, 
                        res -> {
                            log.error(">>> [Naver API] 429 Too Many Requests detected for query: {}", query);
                            return reactor.core.publisher.Mono.error(new RuntimeException("RATE_LIMIT_EXCEEDED"));
                        })
                    .bodyToMono(String.class)
                    .block(); // 동기 처리

             // JSON 응답 파싱
             JsonNode root = objectMapper.readTree(response);
             JsonNode items = root.path("items");
             
             if (items.isArray()) {
                 for (JsonNode item : items) {
                     // 제목과 요약문에서 HTML 태그 제거
                     String title = cleanText(item.path("title").asText());
                     String link = item.path("link").asText();
                     String description = cleanText(item.path("description").asText());
                     String pubDateStr = item.path("pubDate").asText();
                     
                     LocalDateTime pubDate = LocalDateTime.now();
                     try {
                         // 날짜 포맷 파싱
                         pubDate = ZonedDateTime.parse(pubDateStr, PUB_DATE_FORMATTER).toLocalDateTime();
                     } catch (Exception e) {
                         log.warn("Failed to parse pubDate: {}", pubDateStr);
                     }

                     NewsItem newsItem = new NewsItem();
                     newsItem.setTitle(title);
                     newsItem.setLink(link);
                     newsItem.setDescription(description);
                     newsItem.setPubDate(pubDate);
                     newsItem.setAiSummarized(false);
                     newsItems.add(newsItem);
                 }
             }

        } catch (Exception e) {
            log.error("Naver News Search Error: {}", e.getMessage());
        }
        return newsItems;
    }

    /**
     * 뉴스 헤드라인(제목)만 리스트로 반환하는 편의 메서드입니다.
     * @param query 검색어
     * @return 뉴스 제목 리스트
     */
    public List<String> searchNewsHeadlines(String query) {
        List<String> headlines = new ArrayList<>();
        List<NewsItem> items = searchNewsItems(query);
        for (NewsItem item : items) {
            headlines.add(item.getTitle());
        }
        return headlines;
    }

    /**
     * 네이버 증권 주요뉴스 목록을 조회합니다. (5분 메모리 캐시 적용)
     */
    public List<Map<String, Object>> fetchNaverFinanceMainNews(int pageSize) {
        long now = System.currentTimeMillis();
        if (!cachedMainNews.isEmpty() && (now - mainNewsCachedAtMs) < MAIN_NEWS_CACHE_TTL_MS) {
            return cachedMainNews;
        }
        int safeSize = Math.max(1, Math.min(30, pageSize));
        List<Map<String, Object>> list = new ArrayList<>();
        try {
            WebClient webClient = webClientBuilder.build();
            String response = webClient.get()
                    .uri("https://m.stock.naver.com/api/news/list?category=mainnews&pageSize=" + safeSize + "&page=1")
                    .header("User-Agent", "Mozilla/5.0")
                    .retrieve()
                    .bodyToMono(String.class)
                    .block();

            JsonNode root = objectMapper.readTree(response);
            if (root != null && root.isArray()) {
                for (JsonNode item : root) {
                    String title = cleanText(item.path("tit").asText(""));
                    if (title.isEmpty()) continue;
                    String oid = item.path("oid").asText("");
                    String aid = item.path("aid").asText("");
                    if (oid.isEmpty() || aid.isEmpty()) continue;

                    String summary = cleanText(item.path("subcontent").asText(""));
                    String press = item.path("ohnm").asText("");
                    String thumbUrl = item.path("thumbUrl").asText("");
                    String dt = item.path("dt").asText("");
                    String publishedAt = formatNaverDt(dt);
                    String link = "https://n.news.naver.com/mnews/article/" + oid + "/" + aid;

                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("title", title);
                    row.put("summary", summary);
                    row.put("press", press);
                    row.put("thumbUrl", thumbUrl);
                    row.put("publishedAt", publishedAt);
                    row.put("link", link);
                    list.add(row);
                }
            }
            if (!list.isEmpty()) {
                cachedMainNews = Collections.unmodifiableList(list);
                mainNewsCachedAtMs = now;
                return cachedMainNews;
            }
        } catch (Exception e) {
            log.warn("Failed to fetch Naver Finance main news: {}", e.getMessage());
        }
        return cachedMainNews;
    }

    private String formatNaverDt(String dt) {
        if (dt == null || dt.length() < 12) return "";
        // yyyyMMddHHmmss -> MM.dd HH:mm
        return dt.substring(4, 6) + "." + dt.substring(6, 8) + " " + dt.substring(8, 10) + ":" + dt.substring(10, 12);
    }

    /**
     * 네이버 뉴스 검색 API로 최신 부동산 주요뉴스 목록을 조회합니다. (Gemini 미사용, 5분 메모리 캐시)
     */
    public List<Map<String, Object>> fetchNaverRealEstateNews(int limit) {
        long now = System.currentTimeMillis();
        if (!cachedRealEstateNews.isEmpty() && (now - realEstateNewsCachedAtMs) < MAIN_NEWS_CACHE_TTL_MS) {
            return cachedRealEstateNews;
        }
        int safeSize = Math.max(1, Math.min(20, limit));
        List<Map<String, Object>> list = new ArrayList<>();
        try {
            WebClient webClient = webClientBuilder.build();
            String response = webClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .scheme("https")
                            .host("openapi.naver.com")
                            .path("/v1/search/news.json")
                            .queryParam("query", "부동산 아파트 집값")
                            .queryParam("display", safeSize)
                            .queryParam("sort", "date")
                            .build())
                    .header("X-Naver-Client-Id", clientId)
                    .header("X-Naver-Client-Secret", clientSecret)
                    .retrieve()
                    .bodyToMono(String.class)
                    .block();

            JsonNode root = objectMapper.readTree(response);
            JsonNode items = root.path("items");
            if (items != null && items.isArray()) {
                DateTimeFormatter outFmt = DateTimeFormatter.ofPattern("MM.dd HH:mm");
                for (JsonNode item : items) {
                    String title = cleanText(item.path("title").asText(""));
                    String link = item.path("link").asText("");
                    if (title.isEmpty() || link.isEmpty()) continue;

                    String summary = cleanText(item.path("description").asText(""));
                    String pubDateStr = item.path("pubDate").asText("");
                    String publishedAt = "";
                    try {
                        publishedAt = ZonedDateTime.parse(pubDateStr, PUB_DATE_FORMATTER).toLocalDateTime().format(outFmt);
                    } catch (Exception ignored) {}

                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("title", title);
                    row.put("summary", summary);
                    row.put("press", "네이버 부동산 뉴스");
                    row.put("thumbUrl", "");
                    row.put("publishedAt", publishedAt);
                    row.put("link", link);
                    list.add(row);
                }
            }
            if (!list.isEmpty()) {
                cachedRealEstateNews = Collections.unmodifiableList(list);
                realEstateNewsCachedAtMs = now;
                return cachedRealEstateNews;
            }
        } catch (Exception e) {
            log.warn("Failed to fetch Naver real estate news: {}", e.getMessage());
        }
        return cachedRealEstateNews;
    }

    /**
     * 네이버 뉴스 검색 API로 핵심 공시성 뉴스(유상증자·전환사채·공급계약·잠정실적)를 조회합니다. (Gemini 미사용, 10분 캐시)
     */
    public List<Map<String, Object>> fetchCoreDisclosures(int limit) {
        long now = System.currentTimeMillis();
        if (!cachedDisclosures.isEmpty() && (now - disclosuresCachedAtMs) < (MAIN_NEWS_CACHE_TTL_MS * 2)) {
            return cachedDisclosures;
        }
        int safeSize = Math.max(1, Math.min(20, limit));
        List<Map<String, Object>> list = new ArrayList<>();
        java.util.Set<String> seenLinks = new java.util.HashSet<>();
        String[][] queries = {
                {"공시 유상증자", "유증"},
                {"공시 전환사채", "CB"},
                {"단일판매 공급계약 체결", "수주"},
                {"잠정실적 영업이익", "실적"}
        };
        try {
            WebClient webClient = webClientBuilder.build();
            DateTimeFormatter outFmt = DateTimeFormatter.ofPattern("MM.dd HH:mm");
            for (String[] qPair : queries) {
                String query = qPair[0];
                String defaultTag = qPair[1];
                try {
                    String response = webClient.get()
                            .uri(uriBuilder -> uriBuilder
                                    .scheme("https")
                                    .host("openapi.naver.com")
                                    .path("/v1/search/news.json")
                                    .queryParam("query", query)
                                    .queryParam("display", 4)
                                    .queryParam("sort", "date")
                                    .build())
                            .header("X-Naver-Client-Id", clientId)
                            .header("X-Naver-Client-Secret", clientSecret)
                            .retrieve()
                            .bodyToMono(String.class)
                            .block();

                    JsonNode root = objectMapper.readTree(response);
                    JsonNode items = root.path("items");
                    if (items != null && items.isArray()) {
                        for (JsonNode item : items) {
                            String title = cleanText(item.path("title").asText(""));
                            String link = item.path("link").asText("");
                            if (title.isEmpty() || link.isEmpty() || !seenLinks.add(link)) continue;

                            String summary = cleanText(item.path("description").asText(""));
                            String pubDateStr = item.path("pubDate").asText("");
                            String publishedAt = "";
                            String sortKey = "";
                            try {
                                LocalDateTime ldt = ZonedDateTime.parse(pubDateStr, PUB_DATE_FORMATTER).toLocalDateTime();
                                publishedAt = ldt.format(outFmt);
                                sortKey = ldt.toString();
                            } catch (Exception ignored) {}

                            Map<String, Object> row = new LinkedHashMap<>();
                            row.put("tag", defaultTag);
                            row.put("title", title);
                            row.put("summary", summary);
                            row.put("publishedAt", publishedAt);
                            row.put("sortKey", sortKey);
                            row.put("link", link);
                            list.add(row);
                        }
                    }
                } catch (Exception ignored) {}
            }
            list.sort((a, b) -> String.valueOf(b.getOrDefault("sortKey", "")).compareTo(String.valueOf(a.getOrDefault("sortKey", ""))));
            if (list.size() > safeSize) {
                list = new ArrayList<>(list.subList(0, safeSize));
            }
            if (!list.isEmpty()) {
                cachedDisclosures = Collections.unmodifiableList(list);
                disclosuresCachedAtMs = now;
                return cachedDisclosures;
            }
        } catch (Exception e) {
            log.warn("Failed to fetch core disclosures: {}", e.getMessage());
        }
        return cachedDisclosures;
    }

    /**
     * 네이버 모바일 공식 종목별 공시 API를 조회합니다. (API 키 불필요, 5분 종목별 캐시)
     */
    public List<Map<String, Object>> fetchStockDisclosures(String stockCode, int pageSize) {
        if (stockCode == null || !stockCode.trim().matches("[0-9A-Za-z]{6}")) {
            return Collections.emptyList();
        }
        String code = stockCode.trim().toUpperCase();
        int safeSize = Math.max(5, Math.min(50, pageSize));
        long now = System.currentTimeMillis();
        java.util.Map.Entry<Long, List<Map<String, Object>>> cached = stockDisclosureCache.get(code);
        if (cached != null && (now - cached.getKey()) < MAIN_NEWS_CACHE_TTL_MS) {
            return cached.getValue();
        }
        List<Map<String, Object>> list = new ArrayList<>();
        try {
            WebClient webClient = webClientBuilder.build();
            String response = webClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .scheme("https")
                            .host("m.stock.naver.com")
                            .path("/api/stock/" + code + "/disclosure")
                            .queryParam("pageSize", safeSize)
                            .queryParam("page", 1)
                            .build())
                    .header("User-Agent", "Mozilla/5.0")
                    .retrieve()
                    .bodyToMono(String.class)
                    .block();
            if (response != null && !response.isBlank()) {
                JsonNode root = objectMapper.readTree(response);
                if (root.isArray()) {
                    for (JsonNode n : root) {
                        String id = n.path("disclosureId").asText("");
                        String title = cleanText(n.path("title").asText(""));
                        String rawDt = n.path("datetime").asText("");
                        String author = cleanText(n.path("author").asText(""));
                        if (title.isEmpty()) continue;
                        String fmtDt = rawDt.length() >= 16
                                ? rawDt.substring(0, 10).replace("-", ".") + " " + rawDt.substring(11, 16)
                                : rawDt.replace("T", " ");
                        String[] tagInfo = classifyDisclosureTag(title);
                        Map<String, Object> item = new java.util.LinkedHashMap<>();
                        item.put("id", id);
                        item.put("title", title);
                        item.put("datetime", fmtDt);
                        item.put("author", author.isEmpty() ? "DART" : author);
                        item.put("tag", tagInfo[0]);
                        item.put("tone", tagInfo[1]);
                        item.put("url", id.isEmpty()
                                ? "https://m.stock.naver.com/domestic/stock/" + code + "/notice"
                                : "https://m.stock.naver.com/domestic/stock/" + code + "/notice/" + id);
                        list.add(item);
                    }
                }
            }
            if (!list.isEmpty()) {
                stockDisclosureCache.put(code, java.util.Map.entry(now, Collections.unmodifiableList(list)));
            }
            return list;
        } catch (Exception e) {
            log.warn("Failed to fetch stock disclosures for {}: {}", code, e.getMessage());
            return cached != null ? cached.getValue() : Collections.emptyList();
        }
    }

    private String[] classifyDisclosureTag(String title) {
        if (title.contains("유상증자") || title.contains("감자")) return new String[]{"유증", "danger"};
        if (title.contains("전환사채") || title.contains("신주인수권부사채") || title.contains("교환사채")) return new String[]{"CB/BW", "danger"};
        if (title.contains("소송") || title.contains("횡령") || title.contains("배임") || title.contains("거래정지") || title.contains("상장폐지") || title.contains("관리종목")) return new String[]{"주의", "danger"};
        if (title.contains("공급계약") || title.contains("수주") || title.contains("단일판매")) return new String[]{"수주", "positive"};
        if (title.contains("자기주식") || title.contains("자사주") || title.contains("배당")) return new String[]{"주주환원", "positive"};
        if (title.contains("잠정실적") || title.contains("영업(잠정)") || title.contains("매출액또는손익구조")) return new String[]{"실적", "positive"};
        if (title.contains("타법인주식") || title.contains("합병") || title.contains("분할") || title.contains("양수") || title.contains("양도")) return new String[]{"M&A", "info"};
        if (title.contains("정정")) return new String[]{"정정", "warn"};
        return new String[]{"공시", "neutral"};
    }

    /**
     * 네이버 공개 ETF 전체 목록 API 조회 (CP949 디코딩, KIS 쿼터 미사용, 5분 캐시)
     */
    public Map<String, Object> fetchEtfList() {
        long now = System.currentTimeMillis();
        if (!cachedEtfList.isEmpty() && (now - etfListCachedAtMs) < MAIN_NEWS_CACHE_TTL_MS) {
            return cachedEtfList;
        }
        try {
            byte[] rawBytes = webClientBuilder.clone()
                    .codecs(configurer -> configurer.defaultCodecs().maxInMemorySize(4 * 1024 * 1024))
                    .build().get()
                    .uri("https://finance.naver.com/api/sise/etfItemList.nhn")
                    .header("User-Agent", "Mozilla/5.0")
                    .retrieve()
                    .bodyToMono(byte[].class)
                    .block();
            if (rawBytes == null || rawBytes.length == 0) {
                return cachedEtfList;
            }
            String jsonStr = new String(rawBytes, java.nio.charset.Charset.forName("MS949"));
            JsonNode arr = objectMapper.readTree(jsonStr).path("result").path("etfItemList");
            if (!arr.isArray()) {
                return cachedEtfList;
            }

            List<Map<String, Object>> items = new ArrayList<>();
            Map<String, Integer> countsByCategory = new java.util.LinkedHashMap<>();
            long totalAmount = 0L;
            long levAmount = 0L, inv2xAmount = 0L;
            double levRate = 0.0, inv2xRate = 0.0;

            for (JsonNode n : arr) {
                String code = n.path("itemcode").asText("").trim();
                String name = cleanText(n.path("itemname").asText(""));
                if (code.isEmpty() || name.isEmpty()) continue;
                int tabCode = n.path("etfTabCode").asInt(7);
                long nowVal = n.path("nowVal").asLong(0L);
                long changeVal = n.path("changeVal").asLong(0L);
                double changeRate = n.path("changeRate").asDouble(0.0);
                double nav = n.path("nav").asDouble(0.0);
                double disparity = (nav > 0 && nowVal > 0)
                        ? Math.round(((nowVal - nav) / nav) * 10000.0) / 100.0
                        : 0.0;
                double ret3m = n.has("threeMonthEarnRate") && !n.path("threeMonthEarnRate").isNull()
                        ? Math.round(n.path("threeMonthEarnRate").asDouble(0.0) * 100.0) / 100.0
                        : 0.0;
                long quant = n.path("quant").asLong(0L);
                long amount = n.path("amonut").asLong(0L); // 백만원 단위 (네이버 원본 오타 키: amonut)
                long marketSum = n.path("marketSum").asLong(0L); // 억원 단위

                String category = mapEtfCategory(tabCode);
                boolean isDividend = name.contains("배당") || name.contains("커버드콜") || name.contains("인컴") || name.contains("월배당");
                countsByCategory.merge(category, 1, Integer::sum);
                if (isDividend) countsByCategory.merge("배당·커버드콜", 1, Integer::sum);
                totalAmount += amount;

                if ("122630".equals(code)) {
                    levAmount = amount;
                    levRate = changeRate;
                } else if ("252670".equals(code)) {
                    inv2xAmount = amount;
                    inv2xRate = changeRate;
                }

                Map<String, Object> item = new java.util.LinkedHashMap<>();
                item.put("code", code);
                item.put("name", name);
                item.put("category", category);
                item.put("isDividend", isDividend);
                item.put("nowVal", nowVal);
                item.put("changeVal", changeVal);
                item.put("changeRate", changeRate);
                item.put("nav", Math.round(nav * 100.0) / 100.0);
                item.put("disparityRate", disparity);
                item.put("return3m", ret3m);
                item.put("volume", quant);
                item.put("amount", amount);
                item.put("marketCap", marketSum);
                item.put("summary", buildEtfOneLiner(name, category, isDividend));
                items.add(item);
            }

            Map<String, Object> sentiment = new java.util.LinkedHashMap<>();
            long pairSum = levAmount + inv2xAmount;
            sentiment.put("leverageCode", "122630");
            sentiment.put("leverageName", "KODEX 레버리지");
            sentiment.put("leverageAmount", levAmount);
            sentiment.put("leverageRate", levRate);
            sentiment.put("inverseCode", "252670");
            sentiment.put("inverseName", "KODEX 200선물인버스2X");
            sentiment.put("inverseAmount", inv2xAmount);
            sentiment.put("inverseRate", inv2xRate);
            sentiment.put("leverageSharePct", pairSum > 0 ? Math.round((levAmount * 1000.0) / pairSum) / 10.0 : 50.0);

            Map<String, Object> result = new java.util.LinkedHashMap<>();
            result.put("totalCount", items.size());
            result.put("totalAmount", totalAmount);
            result.put("updatedAt", java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Seoul"))
                    .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
            result.put("countsByCategory", countsByCategory);
            result.put("sentiment", sentiment);
            result.put("items", items);

            cachedEtfList = result;
            etfListCachedAtMs = now;
            return result;
        } catch (Exception e) {
            log.warn("Failed to fetch ETF list: {}", e.getMessage());
            return cachedEtfList;
        }
    }

    /**
     * 네이버 공개 ETF 상세 분석 API (설명·기초지수·총보수·분배율·자금유입·구성종목 TOP10·수급)
     */
    public Map<String, Object> fetchEtfDetail(String stockCode) {
        if (stockCode == null || !stockCode.trim().matches("[0-9A-Za-z]{6}")) {
            return Collections.emptyMap();
        }
        String code = stockCode.trim().toUpperCase();
        long now = System.currentTimeMillis();
        java.util.Map.Entry<Long, Map<String, Object>> cached = etfDetailCache.get(code);
        if (cached != null && (now - cached.getKey()) < MAIN_NEWS_CACHE_TTL_MS) {
            return cached.getValue();
        }
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("code", code);
        try {
            WebClient wc = webClientBuilder.clone()
                    .codecs(configurer -> configurer.defaultCodecs().maxInMemorySize(4 * 1024 * 1024))
                    .build();
            String analysisRaw = wc.get()
                    .uri("https://m.stock.naver.com/api/stock/" + code + "/etfAnalysis")
                    .header("User-Agent", "Mozilla/5.0")
                    .retrieve()
                    .bodyToMono(String.class)
                    .block();
            if (analysisRaw != null && !analysisRaw.isBlank()) {
                JsonNode d = objectMapper.readTree(analysisRaw);
                out.put("name", cleanText(d.path("itemName").asText("")));
                out.put("summary", cleanText(d.path("etfSummary").asText("")));
                out.put("issuerName", cleanText(d.path("issuerName").asText("")));
                out.put("baseIndex", cleanText(d.path("etfBaseIndex").asText("")));
                out.put("listedDate", d.path("listedDate").asText(""));
                out.put("marketValue", d.path("marketValue").asText("-"));
                out.put("totalNav", d.path("totalNav").asText("-"));
                out.put("nav", d.path("nav").asDouble(0.0));
                out.put("deviationSign", d.path("deviationSign").asText(""));
                out.put("deviationRate", d.path("deviationRate").asDouble(0.0));
                out.put("totalFee", d.path("totalFee").asDouble(0.0));
                out.put("chaseErrorRate", d.path("chaseErrorRate").asDouble(0.0));

                JsonNode div = d.path("dividend");
                if (div.isObject()) {
                    Map<String, Object> divMap = new java.util.LinkedHashMap<>();
                    divMap.put("yieldTtm", div.path("dividendYieldTtm").asDouble(0.0));
                    divMap.put("perShareTtm", div.path("dividendPerShareTtm").asLong(0L));
                    divMap.put("countThisYear", div.path("dividendCountThisYear").asInt(0));
                    divMap.put("months", div.path("dividendMonthThisYear").asText(""));
                    out.put("dividend", divMap);
                }

                JsonNode inflow = d.path("cumulativeNetInflowList");
                if (inflow.isObject()) {
                    Map<String, Object> infMap = new java.util.LinkedHashMap<>();
                    infMap.put("refDate", inflow.path("referenceDate").asText(""));
                    infMap.put("d1", inflow.path("cumulativeNetInflow1d").asText("-"));
                    infMap.put("w1", inflow.path("cumulativeNetInflow1w").asText("-"));
                    infMap.put("m1", inflow.path("cumulativeNetInflow1m").asText("-"));
                    infMap.put("m3", inflow.path("cumulativeNetInflow3m").asText("-"));
                    infMap.put("y1", inflow.path("cumulativeNetInflow1y").asText("-"));
                    out.put("netInflow", infMap);
                }

                List<Map<String, Object>> holdings = new ArrayList<>();
                JsonNode hArr = d.path("etfTop10MajorConstituentAssets");
                if (hArr.isArray()) {
                    for (JsonNode h : hArr) {
                        Map<String, Object> hm = new java.util.LinkedHashMap<>();
                        hm.put("seq", h.path("seq").asInt(0));
                        hm.put("code", h.path("itemCode").asText(""));
                        hm.put("name", cleanText(h.path("itemName").asText("")));
                        hm.put("weight", h.path("etfWeight").asText(""));
                        holdings.add(hm);
                    }
                }
                out.put("holdings", holdings);
            }

            // 최근 외인/기관 순매수 (integration API)
            try {
                String intRaw = wc.get()
                        .uri("https://m.stock.naver.com/api/stock/" + code + "/integration")
                        .header("User-Agent", "Mozilla/5.0")
                        .retrieve()
                        .bodyToMono(String.class)
                        .block();
                if (intRaw != null && !intRaw.isBlank()) {
                    JsonNode trends = objectMapper.readTree(intRaw).path("dealTrendInfos");
                    List<Map<String, Object>> deals = new ArrayList<>();
                    if (trends.isArray()) {
                        for (int i = 0; i < Math.min(5, trends.size()); i++) {
                            JsonNode t = trends.get(i);
                            Map<String, Object> dm = new java.util.LinkedHashMap<>();
                            dm.put("date", t.path("bizdate").asText(""));
                            dm.put("foreign", t.path("foreignerPureBuyQuant").asText("0"));
                            dm.put("organ", t.path("organPureBuyQuant").asText("0"));
                            dm.put("individual", t.path("individualPureBuyQuant").asText("0"));
                            dm.put("closePrice", t.path("closePrice").asText("0"));
                            deals.add(dm);
                        }
                    }
                    out.put("dealTrends", deals);
                }
            } catch (Exception ignored) {}

            if (out.size() > 1) {
                etfDetailCache.put(code, java.util.Map.entry(now, out));
            }
            return out;
        } catch (Exception e) {
            log.warn("Failed to fetch ETF detail for {}: {}", code, e.getMessage());
            return cached != null ? cached.getValue() : out;
        }
    }

    /**
     * 네이버 증권 국내 ETF 공식 랭킹 TOP 100 조회 (5분 캐시, KIS 쿼터 미사용)
     * type: aum | priceTop | popular | trading | return1m | return3m | return6m
     */
    public Map<String, Object> fetchEtfRanking(String rawType) {
        String type = switch (rawType == null ? "priceTop" : rawType.trim()) {
            case "aum" -> "aum";
            case "popular" -> "popular";
            case "trading" -> "trading";
            case "return1m" -> "return1m";
            case "return3m" -> "return3m";
            case "return6m" -> "return6m";
            default -> "priceTop";
        };
        long now = System.currentTimeMillis();
        java.util.Map.Entry<Long, Map<String, Object>> cached = etfRankingCache.get(type);
        if (cached != null && (now - cached.getKey()) < MAIN_NEWS_CACHE_TTL_MS) {
            return cached.getValue();
        }

        String url = switch (type) {
            case "aum" -> "https://stock.naver.com/api/stockSecurity/etfs/v3/domestic?listingType=aumDesc&index=0&size=100";
            case "popular" -> "https://stock.naver.com/api/stockSecurity/aggregate/domesticPopularEtf?size=100";
            case "trading" -> "https://stock.naver.com/api/stockSecurity/etfs/v3/domestic?listingType=tradingVolumeDesc&index=0&size=100";
            case "return1m" -> "https://stock.naver.com/api/stockSecurity/etfs/v3/domestic?listingType=returnRate1mDesc&index=0&size=100";
            case "return3m" -> "https://stock.naver.com/api/stockSecurity/etfs/v3/domestic?listingType=returnRate3mDesc&index=0&size=100";
            case "return6m" -> "https://stock.naver.com/api/stockSecurity/etfs/v3/domestic?listingType=returnRate6mDesc&index=0&size=100";
            default -> "https://stock.naver.com/api/stockSecurity/etfs/v3/domestic?listingType=tradingValueDesc&index=0&size=100";
        };

        try {
            WebClient wc = webClientBuilder.clone()
                    .codecs(configurer -> configurer.defaultCodecs().maxInMemorySize(4 * 1024 * 1024))
                    .build();
            String raw = wc.get()
                    .uri(url)
                    .header("User-Agent", "Mozilla/5.0")
                    .header("Referer", "https://stock.naver.com/market/stock/kr/etf")
                    .retrieve()
                    .bodyToMono(String.class)
                    .block();
            if (raw == null || raw.isBlank()) {
                return cached != null ? cached.getValue() : Collections.emptyMap();
            }

            JsonNode root = objectMapper.readTree(raw);
            JsonNode arr = "popular".equals(type) ? root : root.path("items");
            if (!arr.isArray()) {
                return cached != null ? cached.getValue() : Collections.emptyMap();
            }

            List<Map<String, Object>> items = new ArrayList<>();
            int rank = 1;
            for (JsonNode n : arr) {
                String code = n.path("itemCode").asText("").trim();
                String name = cleanText(n.path("itemName").asText(""));
                if (code.isEmpty() || name.isEmpty()) continue;

                JsonNode krx = n.has("krx") && n.path("krx").isObject() ? n.path("krx") : n;
                long nowVal = parseLongSafe(krx.path("currentPrice").asText("0"));
                long changeVal = parseLongSafe(krx.path("changePrice").asText("0"));
                double changeRate = parseDoubleSafe(krx.path("changeRate").asText("0"), 0.0);
                long volume = parseLongSafe(krx.path("tradingVolume").asText("0"));
                long tradingValueWon = parseLongSafe(krx.path("tradingValue").asText("0"));
                long amountMillion = Math.round(tradingValueWon / 1_000_000.0);
                long totalNetAssetsWon = parseLongSafe(n.path("totalNetAssets").asText("0"));
                long marketCapEok = Math.round(totalNetAssetsWon / 100_000_000.0);
                double nav = parseDoubleSafe(n.path("iNav").asText("0"), 0.0);
                double disparity = (nav > 0 && nowVal > 0)
                        ? Math.round(((nowVal - nav) / nav) * 10000.0) / 100.0
                        : 0.0;

                String etfType = cleanText(n.path("etfType").asText(""));
                String category = mapEtfTypeToCategory(etfType, name);
                boolean isDividend = name.contains("배당") || name.contains("커버드콜") || name.contains("인컴") || name.contains("월배당");

                Map<String, Object> item = new java.util.LinkedHashMap<>();
                item.put("rank", rank++);
                item.put("code", code);
                item.put("name", name);
                item.put("etfType", etfType);
                item.put("category", category);
                item.put("isDividend", isDividend);
                item.put("nowVal", nowVal);
                item.put("changeVal", changeVal);
                item.put("changeRate", changeRate);
                item.put("nav", Math.round(nav * 100.0) / 100.0);
                item.put("disparityRate", disparity);
                item.put("return1m", parseNullableDouble(n, "returnRate1m"));
                item.put("return3m", parseNullableDouble(n, "returnRate3m"));
                item.put("return6m", parseNullableDouble(n, "returnRate6m"));
                item.put("return1y", parseNullableDouble(n, "returnRate1y"));
                item.put("totalFee", parseNullableDouble(n, "totalFee"));
                item.put("dividendYieldTtm", parseNullableDouble(n, "dividendYieldTtm"));
                item.put("volume", volume);
                item.put("amount", amountMillion);
                item.put("marketCap", marketCapEok);
                item.put("summary", buildEtfOneLiner(name, category, isDividend));
                items.add(item);
            }

            Map<String, Object> result = new java.util.LinkedHashMap<>();
            result.put("type", type);
            result.put("totalCount", items.size());
            result.put("updatedAt", java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Seoul"))
                    .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
            result.put("items", items);

            etfRankingCache.put(type, java.util.Map.entry(now, result));
            return result;
        } catch (Exception e) {
            log.warn("Failed to fetch ETF ranking ({}): {}", type, e.getMessage());
            return cached != null ? cached.getValue() : Collections.emptyMap();
        }
    }

    private long parseLongSafe(String raw) {
        if (raw == null || raw.isBlank()) return 0L;
        try {
            return Long.parseLong(raw.replace(",", "").trim());
        } catch (Exception e) {
            try {
                return Math.round(Double.parseDouble(raw.replace(",", "").trim()));
            } catch (Exception ignored) {
                return 0L;
            }
        }
    }

    private double parseDoubleSafe(String raw, double fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            return Double.parseDouble(raw.replace(",", "").trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private Double parseNullableDouble(JsonNode node, String field) {
        if (!node.has(field) || node.path(field).isNull()) return null;
        String text = node.path(field).asText("").replace(",", "").trim();
        if (text.isEmpty() || "null".equalsIgnoreCase(text)) return null;
        try {
            return Math.round(Double.parseDouble(text) * 100.0) / 100.0;
        } catch (Exception e) {
            return null;
        }
    }

    private String mapEtfTypeToCategory(String etfType, String name) {
        String t = etfType == null ? "" : etfType;
        if (t.contains("인버스") || t.contains("레버리지") || name.contains("레버리지") || name.contains("인버스")) return "레버리지·인버스";
        if (t.contains("채권") || t.contains("금리") || t.contains("머니마켓")) return "채권·금리";
        if (t.contains("원자재") || t.contains("금") || t.contains("원유")) return "원자재";
        if (t.contains("해외")) return "해외주식";
        if (t.contains("대표지수")) return "국내지수";
        if (t.contains("섹터") || t.contains("테마") || t.contains("업종")) return "업종·테마";
        return "기타·혼합";
    }

    private String mapEtfCategory(int tabCode) {
        return switch (tabCode) {
            case 1 -> "국내지수";
            case 2 -> "업종·테마";
            case 3 -> "레버리지·인버스";
            case 4 -> "해외주식";
            case 5 -> "원자재";
            case 6 -> "채권·금리";
            default -> "기타·혼합";
        };
    }

    private String buildEtfOneLiner(String name, String category, boolean isDividend) {
        if (name.contains("인버스2X") || name.contains("곱버스")) return "기초지수 하락 시 2배 수익을 노리는 하락 베팅 ETF";
        if (name.contains("인버스")) return "기초지수 하락 시 수익이 나는 헤지·하락 대응 ETF";
        if (name.contains("레버리지")) return "기초지수 일간 변동률을 2배로 추종하는 공격형 ETF";
        if (name.contains("커버드콜")) return "기초자산 보유 + 콜옵션 매도로 높은 월 분배금을 노리는 ETF";
        if (name.contains("머니마켓") || name.contains("CD금리") || name.contains("KOFR")) return "단기 자금을 주차해 하루 단위 금리 수익을 쌓는 파킹형 ETF";
        if (name.contains("금현물") || name.contains("골드")) return "국제·국내 금 가격 흐름에 연동되는 안전자산 ETF";
        if (name.contains("S&P500")) return "미국 대표 대형주 500개에 분산 투자하는 지수 ETF";
        if (name.contains("나스닥100") || name.contains("나스닥")) return "미국 기술주 중심 대표 지수에 투자하는 해외 ETF";
        if (name.contains("반도체") || name.contains("AI")) return "반도체·AI 밸류체인 핵심 기업에 집중 투자하는 테마 ETF";
        if (name.contains("2차전지") || name.contains("배터리")) return "배터리·소재 관련 핵심 기업에 투자하는 테마 ETF";
        if (isDividend) return "안정적 배당·분배 수익에 초점을 맞춘 인컴형 ETF";
        return switch (category) {
            case "국내지수" -> "국내 대표 주가지수 흐름을 그대로 추종하는 기본형 ETF";
            case "업종·테마" -> "특정 산업·테마 주도주에 묶어 투자하는 섹터 ETF";
            case "해외주식" -> "해외 주요 지수·테마에 원화로 간편 투자하는 ETF";
            case "원자재" -> "금·원유 등 원자재 가격 변동에 연동되는 ETF";
            case "채권·금리" -> "국채·회사채·금리 상품으로 안정성을 높인 채권형 ETF";
            default -> "혼합·자산배분 전략으로 운용되는 ETF";
        };
    }

    /**
     * 텍스트에 포함된 HTML 태그 및 특수문자를 제거합니다.
     * (<b>태그, &quot; 등)
     * @param text 원본 텍스트
     * @return 정제된 텍스트
     */
    private String cleanText(String text) {
        if (text == null) return "";
        return text.replaceAll("<[^>]*>", "") // HTML 태그 제거
                   .replaceAll("&quot;", "\"")
                   .replaceAll("&amp;", "&")
                   .replaceAll("&lt;", "<")
                   .replaceAll("&gt;", ">")
                   .replaceAll("&#39;", "'")
                   .replaceAll("&nbsp;", " ")
                   .trim();
    }
}
