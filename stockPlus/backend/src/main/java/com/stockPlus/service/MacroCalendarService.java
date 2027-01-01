package com.stockPlus.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.reactive.function.client.WebClient;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.*;

/**
 * 외부 경제캘린더(FairEconomy JSON 피드) + 한국/미국 정례 공식을 결합해
 * DB(macro_economic_calendar)에 자동 수집·갱신하는 서비스입니다.
 */
@Service
@RequiredArgsConstructor
public class MacroCalendarService {

    private static final Logger log = LoggerFactory.getLogger(MacroCalendarService.class);
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    private final JdbcTemplate jdbcTemplate;
    private final WebClient.Builder webClientBuilder;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @PostConstruct
    public void ensureTable() {
        try {
            jdbcTemplate.execute(
                "CREATE TABLE IF NOT EXISTS macro_economic_calendar (" +
                "  event_key VARCHAR(120) NOT NULL PRIMARY KEY," +
                "  event_date DATE NOT NULL," +
                "  event_time_kst VARCHAR(24) DEFAULT ''," +
                "  category VARCHAR(16) NOT NULL," +
                "  title VARCHAR(200) NOT NULL," +
                "  impact VARCHAR(16) NOT NULL DEFAULT 'MEDIUM'," +
                "  source VARCHAR(24) NOT NULL DEFAULT 'RULE'," +
                "  forecast VARCHAR(32) DEFAULT ''," +
                "  previous VARCHAR(32) DEFAULT ''," +
                "  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP" +
                ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );
        } catch (Exception e) {
            log.warn(">>> [MacroCalendar] Table check warning: {}", e.getMessage());
        }
    }

    @EventListener(ApplicationReadyEvent.class)
    public void onStartupRefresh() {
        Thread t = new Thread(() -> {
            try {
                Thread.sleep(3000);
                refreshCalendar();
            } catch (Exception e) {
                log.warn(">>> [MacroCalendar] Startup refresh warning: {}", e.getMessage());
            }
        }, "macro-calendar-init");
        t.setDaemon(true);
        t.start();
    }

    /**
     * 매일 오전 06:15 KST에 외부 경제캘린더 + 정례 규칙 일정을 자동 수집/갱신합니다.
     */
    @Scheduled(cron = "0 15 6 * * *", zone = "Asia/Seoul")
    public void refreshCalendar() {
        LocalDate today = LocalDate.now(KST);
        int upserted = 0;

        // 0. 기존 중복/구형 키 정리를 위해 금주 이후 데이터 재구성
        try {
            jdbcTemplate.update("DELETE FROM macro_economic_calendar WHERE event_date >= ?", today);
        } catch (Exception ignored) {}

        // 1. 정례 공식 일정 (앞으로 3개월 자동 계산)
        for (int mOffset = 0; mOffset <= 3; mOffset++) {
            LocalDate baseMonth = today.plusMonths(mOffset).withDayOfMonth(1);

            // 한국 수출입 동향: 매월 1일 09:00 KST
            if (!baseMonth.isBefore(today)) {
                upsertEvent(baseMonth + "_KR_EXPORT", baseMonth, "09:00 KST", "한국",
                        "한국 수출입 동향 발표 (산업부)", "MEDIUM", "RULE", "", "");
                upserted++;
            }

            // 한국 옵션 만기일: 매월 둘째 목요일
            LocalDate optExp = baseMonth.with(TemporalAdjusters.dayOfWeekInMonth(2, DayOfWeek.THURSDAY));
            if (!optExp.isBefore(today)) {
                boolean isQuad = (optExp.getMonthValue() % 3 == 0);
                upsertEvent(optExp + "_KR_OPT", optExp, "15:30 KST", "수급",
                        isQuad ? "한국 선물·옵션 동시만기일 (네 마녀의 날)" : "한국 옵션 만기일", "HIGH", "RULE", "", "");
                upserted++;
            }

            // 미국 비농업 고용보고서: 매월 첫째 금요일 (단, 1월 1일 신정 등 미국 연방 휴장일이면 둘째 금요일로 순연)
            LocalDate nfp = baseMonth.with(TemporalAdjusters.dayOfWeekInMonth(1, DayOfWeek.FRIDAY));
            if (nfp.getMonthValue() == 1 && nfp.getDayOfMonth() == 1) {
                nfp = nfp.plusWeeks(1);
            }
            if (!nfp.isBefore(today)) {
                upsertEvent(nfp + "_US_NFP", nfp, "22:30 KST", "미국",
                        "미국 비농업 고용보고서 & 실업률", "HIGH", "RULE", "", "");
                upserted++;
            }
            // 잘못 생성된 1월 1일 신정 NFP 행 제거
            LocalDate jan1 = LocalDate.of(baseMonth.getYear(), 1, 1);
            try {
                jdbcTemplate.update("DELETE FROM macro_calendar_events WHERE event_key = ?", jan1 + "_US_NFP");
            } catch (Exception ignored) {}
        }

        // 2. 주요 확정 거시·증시 앵커 일정 (연말 및 2027년 1분기 — 동일 날짜에 FEED가 있으면 FEED가 덮어씀)
        Object[][] anchors = {
                {"2026-12-23_US_PCE", "2026-12-23", "22:30 KST", "미국", "미국 11월 개인소비지출(PCE) 물가지수", "HIGH"},
                {"2026-12-28_KR_DIV", "2026-12-28", "09:00 KST", "한국", "2026년 한국 증시 배당락일", "HIGH"},
                {"2026-12-30_KR_CLOSE", "2026-12-30", "15:30 KST", "한국", "2026년 한국 증시 폐장일 (최종 거래일)", "MEDIUM"},
                {"2027-01-04_KR_OPEN", "2027-01-04", "10:00 KST", "한국", "2027년 한국 증시 개장일", "MEDIUM"},
                {"2027-01-13_US_CPI", "2027-01-13", "22:30 KST", "미국", "미국 12월 소비자물가지수(CPI) 발표", "HIGH"},
                {"2027-01-14_KR_BOK", "2027-01-14", "10:00 KST", "한국", "한국은행 금융통화위원회 기준금리 결정", "HIGH"},
                {"2027-01-28_US_PCE", "2027-01-28", "22:30 KST", "미국", "미국 12월 개인소비지출(PCE) 물가지수", "HIGH"},
                {"2027-01-29_US_FOMC", "2027-01-29", "04:00 KST", "미국", "미국 연준(Fed) FOMC 기준금리 결정", "HIGH"},
                {"2027-02-10_US_CPI", "2027-02-10", "22:30 KST", "미국", "미국 1월 소비자물가지수(CPI) 발표", "HIGH"},
                {"2027-02-25_KR_BOK", "2027-02-25", "10:00 KST", "한국", "한국은행 금융통화위원회 기준금리 결정", "MEDIUM"},
                {"2027-02-25_US_PCE", "2027-02-25", "22:30 KST", "미국", "미국 1월 개인소비지출(PCE) 물가지수", "HIGH"},
                {"2027-03-19_US_FOMC", "2027-03-19", "03:00 KST", "미국", "미국 연준(Fed) FOMC 기준금리 결정", "HIGH"},
                {"2027-03-31_US_PCE", "2027-03-31", "21:30 KST", "미국", "미국 2월 개인소비지출(PCE) 물가지수", "HIGH"}
        };
        for (Object[] a : anchors) {
            LocalDate dt = LocalDate.parse((String) a[1]);
            if (!dt.isBefore(today)) {
                upsertEvent((String) a[0], dt, (String) a[2], (String) a[3], (String) a[4], (String) a[5], "ANCHOR", "", "");
                upserted++;
            }
        }

        // 3. 외부 경제캘린더 JSON 자동 수집 (이번 주 + 다음 주)
        String[] feedUrls = {
                "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
                "https://nfs.faireconomy.media/ff_calendar_nextweek.json"
        };
        WebClient webClient = webClientBuilder.build();
        DateTimeFormatter kstTimeFmt = DateTimeFormatter.ofPattern("HH:mm 'KST'");

        for (String url : feedUrls) {
            try {
                String body = webClient.get()
                        .uri(url)
                        .header("User-Agent", "StockPlus/1.0")
                        .retrieve()
                        .bodyToMono(String.class)
                        .block();
                if (body == null || body.isBlank()) continue;

                JsonNode arr = objectMapper.readTree(body);
                if (!arr.isArray()) continue;

                for (JsonNode item : arr) {
                    String country = item.path("country").asText("");
                    if (!"USD".equalsIgnoreCase(country)) continue;

                    String rawImpact = item.path("impact").asText("");
                    String rawTitle = item.path("title").asText("").trim();
                    if (rawTitle.isEmpty()) continue;

                    String koTitle = translateMacroTitle(rawTitle);
                    boolean isHigh = "High".equalsIgnoreCase(rawImpact);
                    if (!isHigh && koTitle == null) continue; // Medium은 핵심 지표만 선별

                    String finalTitle = koTitle != null ? koTitle : ("미국 " + rawTitle);
                    String dateIso = item.path("date").asText("");
                    if (dateIso.isEmpty()) continue;

                    ZonedDateTime kstDt = ZonedDateTime.parse(dateIso).withZoneSameInstant(KST);
                    LocalDate evDate = kstDt.toLocalDate();
                    if (evDate.isBefore(today)) continue;

                    String timeStr = kstDt.format(kstTimeFmt);
                    String forecast = item.path("forecast").asText("").trim();
                    String previous = item.path("previous").asText("").trim();
                    String key = buildCanonicalFeedKey(evDate, rawTitle);

                    upsertEvent(key, evDate, timeStr, "미국", finalTitle, isHigh ? "HIGH" : "MEDIUM", "FEED", forecast, previous);
                    upserted++;
                }
            } catch (Exception e) {
                log.warn(">>> [MacroCalendar] Feed fetch warning ({}): {}", url, e.getMessage());
            }
        }

        // 지난 일정 정리 (7일 이전 데이터 삭제)
        try {
            jdbcTemplate.update("DELETE FROM macro_economic_calendar WHERE event_date < ?", today.minusDays(7));
        } catch (Exception ignored) {}

        log.info(">>> [MacroCalendar] Refreshed {} macro calendar entries.", upserted);
    }

    public List<Map<String, Object>> getUpcomingCalendar(int limit) {
        LocalDate today = LocalDate.now(KST);
        int safeLimit = Math.max(1, Math.min(20, limit));
        String[] yoil = {"", "월", "화", "수", "목", "금", "토", "일"};

        try {
            List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT event_date, event_time_kst, category, title, impact, forecast, previous " +
                "FROM macro_economic_calendar " +
                "WHERE event_date >= ? " +
                "ORDER BY event_date ASC, CASE impact WHEN 'HIGH' THEN 1 ELSE 2 END ASC, event_time_kst ASC " +
                "LIMIT ?",
                today, safeLimit
            );

            List<Map<String, Object>> result = new ArrayList<>();
            for (Map<String, Object> r : rows) {
                Object dateObj = r.get("event_date");
                LocalDate dt = dateObj instanceof java.sql.Date
                        ? ((java.sql.Date) dateObj).toLocalDate()
                        : LocalDate.parse(String.valueOf(dateObj));
                long dDay = ChronoUnit.DAYS.between(today, dt);
                String dateLabel = String.format("%d.%02d.%02d (%s)", dt.getYear(), dt.getMonthValue(), dt.getDayOfMonth(), yoil[dt.getDayOfWeek().getValue()]);
                String dDayLabel = dDay == 0 ? "D-DAY" : ("D-" + dDay);

                String title = String.valueOf(r.get("title"));
                String timeKst = r.get("event_time_kst") != null ? String.valueOf(r.get("event_time_kst")).trim() : "";
                if (!timeKst.isEmpty() && !title.contains("KST")) {
                    title = title + " (" + timeKst + ")";
                }
                String forecast = r.get("forecast") != null ? String.valueOf(r.get("forecast")).trim() : "";
                String previous = r.get("previous") != null ? String.valueOf(r.get("previous")).trim() : "";
                if (!forecast.isEmpty() || !previous.isEmpty()) {
                    StringBuilder fp = new StringBuilder(" [");
                    if (!forecast.isEmpty()) fp.append("예상 ").append(forecast);
                    if (!forecast.isEmpty() && !previous.isEmpty()) fp.append(" / ");
                    if (!previous.isEmpty()) fp.append("이전 ").append(previous);
                    fp.append("]");
                    title = title + fp;
                }

                Map<String, Object> m = new LinkedHashMap<>();
                m.put("isoDate", dt.toString());
                m.put("date", dateLabel);
                m.put("dDay", dDayLabel);
                m.put("category", String.valueOf(r.get("category")));
                m.put("title", title);
                m.put("impact", String.valueOf(r.get("impact")));
                result.add(m);
            }
            return result;
        } catch (Exception e) {
            log.warn(">>> [MacroCalendar] Query error: {}", e.getMessage());
            return Collections.emptyList();
        }
    }

    private void upsertEvent(String key, LocalDate date, String timeKst, String category, String title,
                             String impact, String source, String forecast, String previous) {
        jdbcTemplate.update(
            "INSERT INTO macro_economic_calendar (event_key, event_date, event_time_kst, category, title, impact, source, forecast, previous) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
            "ON DUPLICATE KEY UPDATE event_date=VALUES(event_date), event_time_kst=VALUES(event_time_kst), " +
            "category=VALUES(category), title=VALUES(title), impact=VALUES(impact), source=VALUES(source), " +
            "forecast=VALUES(forecast), previous=VALUES(previous)",
            key, date, timeKst, category, title, impact, source, forecast, previous
        );
    }

    private String buildCanonicalFeedKey(LocalDate evDate, String rawTitle) {
        String lower = rawTitle.toLowerCase();
        if (lower.contains("pce price index")) return evDate + "_US_PCE";
        if (lower.contains("cpi") && !lower.contains("core")) return evDate + "_US_CPI";
        if (lower.contains("federal funds rate") || lower.contains("fomc statement")) return evDate + "_US_FOMC";
        if (lower.contains("non-farm employment")) return evDate + "_US_NFP";
        String key = evDate + "_FF_" + rawTitle.replaceAll("[^A-Za-z0-9]", "");
        return key.length() > 110 ? key.substring(0, 110) : key;
    }

    private String translateMacroTitle(String raw) {
        String lower = raw.toLowerCase();
        if (lower.contains("core pce price index")) return "미국 근원 PCE 물가지수 (Core PCE)";
        if (lower.contains("pce price index")) return "미국 개인소비지출(PCE) 물가지수";
        if (lower.contains("core cpi")) return "미국 근원 소비자물가지수(Core CPI)";
        if (lower.contains("cpi")) return "미국 소비자물가지수(CPI)";
        if (lower.contains("non-farm employment")) return "미국 비농업 고용보고서 (NFP)";
        if (lower.contains("unemployment rate")) return "미국 실업률";
        if (lower.contains("federal funds rate") || lower.contains("fomc statement")) return "미국 연준(Fed) FOMC 기준금리 결정";
        if (lower.contains("fomc meeting minutes")) return "미국 연준(Fed) FOMC 의사록 공개";
        if (lower.contains("gdp price index")) return "미국 GDP 물가지수 (Price Index)";
        if (lower.contains("gdp")) return "미국 분기 GDP 성장률";
        if (lower.contains("retail sales")) return "미국 소매판매";
        if (lower.contains("ppi")) return "미국 생산자물가지수(PPI)";
        if (lower.contains("ism manufacturing pmi")) return "미국 ISM 제조업 PMI";
        if (lower.contains("ism services pmi")) return "미국 ISM 서비스업 PMI";
        return null;
    }
}
