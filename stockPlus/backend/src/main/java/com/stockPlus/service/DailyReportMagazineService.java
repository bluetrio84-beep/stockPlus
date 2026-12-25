package com.stockPlus.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 네이버 증권 리서치 6개 카테고리(~70건) 통합 요약 데일리 매거진 조회·생성·블로그 임시저장 서비스
 */
@Service
@RequiredArgsConstructor
public class DailyReportMagazineService {

    private static final Logger log = LoggerFactory.getLogger(DailyReportMagazineService.class);
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final String SHARED_DIR = "/Projects/img/snapshots";

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final Map<String, Map<String, Object>> jobStatuses = new ConcurrentHashMap<>();

    @PostConstruct
    public void ensureTable() {
        try {
            jdbcTemplate.execute(
                "CREATE TABLE IF NOT EXISTS daily_report_magazine (" +
                "  report_date DATE NOT NULL PRIMARY KEY," +
                "  title VARCHAR(255) NOT NULL," +
                "  report_count INT NOT NULL DEFAULT 0," +
                "  summary_json LONGTEXT," +
                "  rendered_html LONGTEXT," +
                "  status VARCHAR(24) NOT NULL DEFAULT 'READY'," +
                "  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP," +
                "  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP" +
                ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );
        } catch (Exception e) {
            log.warn(">>> [DailyMagazine] Table check warning: {}", e.getMessage());
        }
    }

    public List<Map<String, Object>> getAvailableDates() {
        return jdbcTemplate.queryForList(
            "SELECT DATE_FORMAT(report_date, '%Y-%m-%d') AS reportDate, title, report_count AS reportCount, status " +
            "FROM daily_report_magazine ORDER BY report_date DESC LIMIT 60"
        );
    }

    public Map<String, Object> getMagazine(String dateStr) {
        Map<String, Object> res = new LinkedHashMap<>();
        List<Map<String, Object>> dates = getAvailableDates();
        res.put("availableDates", dates);

        List<Map<String, Object>> rows;
        if (dateStr != null && !dateStr.isBlank()) {
            rows = jdbcTemplate.queryForList(
                "SELECT DATE_FORMAT(report_date, '%Y-%m-%d') AS reportDate, title, report_count AS reportCount, " +
                "summary_json AS summaryJson, rendered_html AS renderedHtml, status, " +
                "DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i') AS updatedAt " +
                "FROM daily_report_magazine WHERE report_date = ? LIMIT 1",
                dateStr.trim()
            );
        } else {
            rows = jdbcTemplate.queryForList(
                "SELECT DATE_FORMAT(report_date, '%Y-%m-%d') AS reportDate, title, report_count AS reportCount, " +
                "summary_json AS summaryJson, rendered_html AS renderedHtml, status, " +
                "DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i') AS updatedAt " +
                "FROM daily_report_magazine ORDER BY report_date DESC LIMIT 1"
            );
        }

        if (rows.isEmpty()) {
            res.put("found", false);
            res.put("reportDate", dateStr != null && !dateStr.isBlank() ? dateStr : LocalDate.now(KST).toString());
            res.put("magazine", null);
            return res;
        }

        Map<String, Object> row = new LinkedHashMap<>(rows.get(0));
        Object rawJson = row.get("summaryJson");
        if (rawJson instanceof String jsonStr && !jsonStr.isBlank()) {
            try {
                row.put("summary", objectMapper.readValue(jsonStr, Map.class));
            } catch (Exception e) {
                row.put("summary", null);
            }
        }
        res.put("found", true);
        res.put("reportDate", row.get("reportDate"));
        res.put("magazine", row);
        return res;
    }

    public Map<String, Object> startGenerateAsync(String dateStr) {
        String targetDate = (dateStr != null && !dateStr.isBlank())
                ? dateStr.trim()
                : LocalDate.now(KST).toString();

        Map<String, Object> existing = jobStatuses.get(targetDate);
        if (existing != null && "RUNNING".equals(existing.get("status"))) {
            return existing;
        }

        Map<String, Object> statusMap = new LinkedHashMap<>();
        statusMap.put("status", "RUNNING");
        statusMap.put("date", targetDate);
        statusMap.put("message", "네이버 증권 리서치 취합 및 AI 요약·카드뉴스 생성 중...");
        statusMap.put("startedAt", System.currentTimeMillis());
        jobStatuses.put(targetDate, statusMap);

        Thread worker = new Thread(() -> {
            try {
                Map<String, Object> result = generateMagazine(targetDate);
                Map<String, Object> done = new LinkedHashMap<>();
                done.put("date", targetDate);
                done.put("status", result.getOrDefault("status", "ERROR"));
                done.put("message", result.getOrDefault("message",
                        "SUCCESS".equals(result.get("status"))
                                ? "생성 완료! 총 " + result.getOrDefault("reportCount", 0) + "건 취합"
                                : "매거진 생성 실패"));
                done.put("reportCount", result.get("reportCount"));
                done.put("finishedAt", System.currentTimeMillis());
                jobStatuses.put(targetDate, done);
            } catch (Exception e) {
                log.error(">>> [DailyMagazine] async generate failed", e);
                Map<String, Object> err = new LinkedHashMap<>();
                err.put("date", targetDate);
                err.put("status", "ERROR");
                err.put("message", "매거진 생성 실패: " + e.getMessage());
                err.put("finishedAt", System.currentTimeMillis());
                jobStatuses.put(targetDate, err);
            }
        }, "magazine-gen-" + targetDate);
        worker.setDaemon(true);
        worker.start();

        return statusMap;
    }

    public Map<String, Object> getGenerateStatus(String dateStr) {
        String targetDate = (dateStr != null && !dateStr.isBlank())
                ? dateStr.trim()
                : LocalDate.now(KST).toString();
        Map<String, Object> st = jobStatuses.get(targetDate);
        if (st == null) {
            Map<String, Object> idle = new LinkedHashMap<>();
            idle.put("status", "IDLE");
            idle.put("date", targetDate);
            return idle;
        }
        return st;
    }

    public Map<String, Object> generateMagazine(String dateStr) {
        String targetDate = (dateStr != null && !dateStr.isBlank())
                ? dateStr.trim()
                : LocalDate.now(KST).toString();
        Map<String, Object> res = new LinkedHashMap<>();
        try {
            ProcessBuilder pb = new ProcessBuilder(
                "docker", "exec", "stockplus-collector-1",
                "python3", "/app/daily_magazine_generator.py", "--date", targetDate
            );
            pb.redirectErrorStream(true);
            Process process = pb.start();

            List<String> outputLines = new ArrayList<>();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.trim().isEmpty()) {
                        outputLines.add(line.trim());
                    }
                }
            }
            int exitCode = process.waitFor();
            String lastLine = outputLines.isEmpty() ? "" : outputLines.get(outputLines.size() - 1);

            if (exitCode == 0 && lastLine.startsWith("{")) {
                @SuppressWarnings("unchecked")
                Map<String, Object> parsed = objectMapper.readValue(lastLine, Map.class);
                res.putAll(parsed);
                res.put("data", getMagazine(targetDate));
                return res;
            }

            res.put("status", "ERROR");
            res.put("message", lastLine.isEmpty() ? "매거진 생성 스크립트 응답 없음 (exit=" + exitCode + ")" : lastLine);
        } catch (Exception e) {
            log.error(">>> [DailyMagazine] generate failed", e);
            res.put("status", "ERROR");
            res.put("message", "매거진 생성 실패: " + e.getMessage());
        }
        return res;
    }

    public Map<String, Object> createBlogDraft(String dateStr) {
        Map<String, Object> res = new LinkedHashMap<>();
        try {
            String targetDate = (dateStr != null && !dateStr.isBlank())
                    ? dateStr.trim()
                    : LocalDate.now(KST).toString();

            List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT title, rendered_html AS renderedHtml FROM daily_report_magazine WHERE report_date = ? LIMIT 1",
                targetDate
            );
            if (rows.isEmpty()) {
                res.put("status", "ERROR");
                res.put("message", targetDate + " 기준 생성된 데일리 매거진이 없습니다.");
                return res;
            }

            String title = Objects.toString(rows.get(0).get("title"), "데일리 증시 리포트");
            String renderedHtml = Objects.toString(rows.get(0).get("renderedHtml"), "");
            if (renderedHtml.isBlank()) {
                res.put("status", "ERROR");
                res.put("message", "블로그 발행용 HTML 본문이 비어 있습니다.");
                return res;
            }

            File dir = new File(SHARED_DIR);
            if (!dir.exists()) dir.mkdirs();

            String draftFilename = "naver_draft_magazine_" + targetDate + ".json";
            File draftFile = new File(SHARED_DIR + "/" + draftFilename);
            Map<String, String> draftData = new LinkedHashMap<>();
            draftData.put("title", title);
            draftData.put("content", renderedHtml);
            objectMapper.writeValue(draftFile, draftData);

            ProcessBuilder pb = new ProcessBuilder(
                "docker", "exec", "stockplus-collector-1",
                "python3", "/app/naver_blog_draft.py", "/app/snapshots/" + draftFilename
            );
            pb.redirectErrorStream(true);
            Process process = pb.start();

            String lastLine = "";
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.trim().isEmpty()) lastLine = line.trim();
                }
            }
            process.waitFor();

            if (lastLine.startsWith("{")) {
                @SuppressWarnings("unchecked")
                Map<String, Object> parsed = objectMapper.readValue(lastLine, Map.class);
                return parsed;
            }

            res.put("status", "ERROR");
            res.put("message", lastLine.isEmpty() ? "임시저장 스크립트 응답 없음" : lastLine);
        } catch (Exception e) {
            log.error(">>> [DailyMagazine] blog draft failed", e);
            res.put("status", "ERROR");
            res.put("message", "네이버 블로그 임시저장 실패: " + e.getMessage());
        }
        return res;
    }
}
