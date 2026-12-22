package com.stockPlus.service;

import com.stockPlus.domain.NewsItem;
import com.stockPlus.mapper.NewsMapper;
import com.stockPlus.mapper.UserKeywordMapper;
import com.stockPlus.mapper.UserMapper;
import com.rometools.rome.feed.synd.SyndEntry;
import com.rometools.rome.feed.synd.SyndFeed;
import com.rometools.rome.io.SyndFeedInput;
import com.rometools.rome.io.XmlReader;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.URL;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.Date;
import java.util.List;

@Service
@RequiredArgsConstructor
@Slf4j
public class NewsService {

    private final NewsMapper newsMapper;
    private final GeminiService geminiService;
    private final NaverService naverService;
    private final UserKeywordMapper userKeywordMapper;
    private final UserMapper userMapper;

    private static final List<String> RSS_FEED_URLS = Arrays.asList(
        "https://rss.hankyung.com/feed/market.xml",
        "https://news.einfomax.co.kr/rss/S1N1.xml",
        "https://www.mk.co.kr/rss/30100041/",
        "https://www.sedaily.com/Rss/Stock"
    );

    private static final List<String> JUNK_KEYWORDS = Arrays.asList(
        "무료", "상담", "카톡", "선착순", "비밀", "급등예고", "공개", "폭등", "세력", "추천주", "종목추천"
    );

    @EventListener(ApplicationReadyEvent.class)
    public void initData() {
        log.info("NewsService: 뉴스 수집 및 AI 요약 배치는 매시 정각/5분에 실행됩니다.");
    }

    @Scheduled(cron = "0 5 8-23 * * *") 
    @Transactional
    public void fetchAndSaveNews() {
        log.info(">>> [News Pipeline] Starting personalized news fetch & summary...");
        int totalSavedOverall = 0;
        
        List<String> allUserIds = userMapper.findAllActiveUserIds(); // [v17.9] 활성 사용자만 처리
        log.info(">>> [News Pipeline] Found {} active users to process.", allUserIds.size());
        
        for (String usrId : allUserIds) {
            log.info(">>> [News Pipeline] Processing start for user: {}", usrId);
            int userSavedThisCycle = 0;
            int userSummarizedThisCycle = 0;
            final int MAX_NEWS_TO_SAVE = 4;
            final int MAX_AI_SUMMARIES = 3;

            try {
                List<String> keywords = userKeywordMapper.findKeywordsByUsrId(usrId);
                if (keywords == null || keywords.isEmpty()) {
                    log.info(">>> [News Pipeline] No keywords for user {}, skipping.", usrId);
                    continue;
                }

                // 등록된 모든 키워드를 균등하게 1~2건씩 수집 (키워드당 최대 2건, 전체 최대 12건)
                final int MAX_PER_KEYWORD = 2;
                final int MAX_USER_CYCLE_NEWS = Math.min(12, Math.max(6, keywords.size() * MAX_PER_KEYWORD));
                java.util.Set<String> seenTitles = new java.util.HashSet<>();

                for (String keyword : keywords) {
                    if (userSavedThisCycle >= MAX_USER_CYCLE_NEWS) break;
                    String cleanKw = keyword.trim();
                    if (cleanKw.isEmpty()) continue;

                    // [v36.30] Naver API Throttling: 호출 전 미세 딜레이 주입 (429 에러 방지)
                    try { Thread.sleep(400); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }

                    List<NewsItem> items = null;
                    try {
                        items = naverService.searchNewsItems(cleanKw);
                    } catch (Exception e) {
                        if (e.getMessage() != null && e.getMessage().contains("RATE_LIMIT_EXCEEDED")) {
                            log.error(">>> [News Pipeline] Naver API Quota exceeded. Aborting this cycle entirely.");
                            return; // 이번 시간대 뉴스 수집 전면 중단
                        }
                        log.warn(">>> [News Pipeline] Search error for keyword '{}': {}", cleanKw, e.getMessage());
                    }

                    if (items == null || items.isEmpty()) continue;

                    String kwLower = cleanKw.toLowerCase();
                    int keywordSaved = 0;
                    for (NewsItem item : items) {
                        if (userSavedThisCycle >= MAX_USER_CYCLE_NEWS || keywordSaved >= MAX_PER_KEYWORD) break;
                        String title = item.getTitle() != null ? item.getTitle() : "";
                        String desc = item.getDescription() != null ? item.getDescription() : "";
                        String titleKey = title.replaceAll("\\s+", "").toLowerCase();
                        boolean exactMatch = title.toLowerCase().contains(kwLower) || desc.toLowerCase().contains(kwLower);
                        if (exactMatch && isNotJunk(title, desc) && seenTitles.add(titleKey)) {
                            item.setUsrId(usrId);
                            if (newsMapper.saveNews(item) > 0) {
                                userSavedThisCycle++;
                                keywordSaved++;
                            }
                        }
                    }
                }
                
                // 2. [가중치 2순위] RSS 피드 보충 (제목에 사용자 키워드가 직접 포함된 경우만 엄선, 없으면 수집 안 함)
                if (userSavedThisCycle < MAX_USER_CYCLE_NEWS) {
                    for (String feedUrl : RSS_FEED_URLS) {
                        if (userSavedThisCycle >= MAX_USER_CYCLE_NEWS) break;
                        try {
                            URL url = new URL(feedUrl);
                            SyndFeedInput input = new SyndFeedInput();
                            SyndFeed feed = input.build(new XmlReader(url));
                            for (SyndEntry entry : feed.getEntries()) {
                                if (userSavedThisCycle >= MAX_NEWS_TO_SAVE) break;
                                
                                String title = entry.getTitle() != null ? entry.getTitle().toLowerCase() : "";
                                String desc = (entry.getDescription() != null ? entry.getDescription().getValue() : "").toLowerCase();
                                boolean hasKeywordInTitle = keywords.stream().anyMatch(k -> !k.trim().isEmpty() && title.contains(k.trim().toLowerCase()));
                                String titleKey = title.replaceAll("\\s+", "");

                                if (hasKeywordInTitle && isNotJunk(title, desc) && seenTitles.add(titleKey)) {
                                    NewsItem newsItem = convertToNewsItem(entry);
                                    newsItem.setUsrId(usrId);
                                    if (newsMapper.saveNews(newsItem) > 0) userSavedThisCycle++;
                                }
                            }
                        } catch (Exception e) {
                            log.error(">>> [News Pipeline] RSS Fetch Error: {}", e.getMessage());
                        }
                    }
                }

                // 3. [핵심] 사용자별 Gemini AI 요약 생성 (최근 10개 중 미요약 기사 최대 3건만 요약)
                List<NewsItem> recentNews = newsMapper.findRecentNews(usrId, 10);
                for (NewsItem n : recentNews) {
                    if (userSummarizedThisCycle >= MAX_AI_SUMMARIES) break;
                    if (!n.isAiSummarized()) {
                        log.info(">>> [AI Summary] Summarizing for {}: {}", usrId, n.getTitle());
                        String summary = geminiService.summarizeNews(n.getTitle(), n.getDescription());
                        if (summary != null && !summary.contains("실패") && !summary.isEmpty()) {
                            n.setAiSummary(summary);
                            n.setAiSummarized(true);
                            newsMapper.updateAiSummary(n);
                            userSummarizedThisCycle++;
                        }
                    }
                }
                totalSavedOverall += userSavedThisCycle;
                log.info(">>> [News Pipeline] Completed for user: {}. (Saved: {}, Summarized Today: {})", usrId, userSavedThisCycle, userSummarizedThisCycle);
            } catch (Exception e) {
                log.error(">>> [News Pipeline] Error for user {}: {}", usrId, e.getMessage());
            }
        }
        log.info(">>> [News Pipeline] Entire process finished. Total new items: {}", totalSavedOverall);
    }

    private boolean isNotJunk(String title, String desc) {
        if (title == null) return false;
        String combined = (title + (desc != null ? desc : "")).toLowerCase();
        for (String junk : JUNK_KEYWORDS) {
            if (combined.contains(junk)) return false;
        }
        return true;
    }

    public List<NewsItem> getRecentNews(String usrId) {
        return newsMapper.findRecentNews(usrId, 20); 
    }

    private NewsItem convertToNewsItem(SyndEntry entry) {
        LocalDateTime publishedDate = LocalDateTime.now();
        if (entry.getPublishedDate() != null) {
            publishedDate = convertToLocalDateTime(entry.getPublishedDate());
        }
        return NewsItem.builder()
                .title(cleanText(entry.getTitle()))
                .link(entry.getLink())
                .description(cleanText(entry.getDescription() != null ? entry.getDescription().getValue() : ""))
                .pubDate(publishedDate)
                .isAiSummarized(false)
                .build();
    }

    private String cleanText(String text) {
        if (text == null) return "";
        return text.replaceAll("<[^>]*>", "").replaceAll("&[^;]+;", " ").trim();
    }

    private LocalDateTime convertToLocalDateTime(Date dateToConvert) {
        return dateToConvert.toInstant().atZone(ZoneId.of("Asia/Seoul")).toLocalDateTime();
    }
}