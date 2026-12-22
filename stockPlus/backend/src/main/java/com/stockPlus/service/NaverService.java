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
    private static final long MAIN_NEWS_CACHE_TTL_MS = 5 * 60 * 1000L;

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
