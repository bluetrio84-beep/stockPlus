package com.stockPlus.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;
import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.lang.management.ManagementFactory;
import java.lang.management.OperatingSystemMXBean;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;

@Service
@Slf4j
@RequiredArgsConstructor
public class SystemMonitoringService {

    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final Set<String> ALLOWED_CONTAINERS = new LinkedHashSet<>(Arrays.asList(
            "stockplus-frontend-1",
            "stockplus-backend-1",
            "stockplus-collector-1",
            "projects-mysql-1"
    ));

    private final OperatingSystemMXBean osBean = ManagementFactory.getOperatingSystemMXBean();
    private final DataSource dataSource;
    private final KisAuthService kisAuthService;
    private final GeminiService geminiService;

    /**
     * 실시간 시스템 지표, 컨테이너 상태, 디스크/Docker 용량, 최근 1시간 기준 장애 위험도 조회
     */
    public Map<String, Object> getSystemMetrics() {
        Map<String, Object> metrics = new LinkedHashMap<>();

        // 1. CPU & JVM Memory
        double cpuLoad = getProcessCpuLoad();
        long maxMemory = Runtime.getRuntime().maxMemory();
        long totalMemory = Runtime.getRuntime().totalMemory();
        long freeMemory = Runtime.getRuntime().freeMemory();
        long usedMemory = totalMemory - freeMemory;
        double memoryUsage = maxMemory > 0 ? (double) usedMemory / maxMemory * 100.0 : 0.0;

        double cpuPct = Math.round(cpuLoad * 1000.0) / 10.0;
        double memPct = Math.round(memoryUsage * 10.0) / 10.0;
        metrics.put("cpuLoad", cpuPct);
        metrics.put("memoryUsage", memPct);

        // 2. DB & KIS Status
        int dbSessions = getActiveDbSessions();
        Map<String, Object> kisStatus = getKisApiStatus();
        metrics.put("dbSessions", dbSessions);
        metrics.put("kisStatus", kisStatus);

        // 3. Containers & Disk / Docker Usage
        List<Map<String, Object>> containers = getContainerStatuses();
        int runningCount = 0;
        int downCount = 0;
        for (Map<String, Object> c : containers) {
            if (Boolean.TRUE.equals(c.get("running"))) runningCount++;
            else downCount++;
        }
        metrics.put("containers", containers);

        Map<String, Object> disk = getDiskUsage();
        metrics.put("disk", disk);
        metrics.put("dockerDf", getDockerBuildCacheInfo());

        // 4. Recent Logs (last 1 hour ERROR count for accurate risk score)
        List<String> recentErrors = getFilteredLogs("backend", "ERROR", "", 50);
        int recent1hErrors = countRecentErrorsLastHour(recentErrors);
        metrics.put("recentErrors", recentErrors);
        metrics.put("errorCount", recent1hErrors);
        metrics.put("totalLogErrorsShown", recentErrors.size());

        // 5. Realistic Failure Probability (starts from 0%, based on live metrics & last 1h errors)
        double diskPct = disk.get("usePct") instanceof Number ? ((Number) disk.get("usePct")).doubleValue() : 0.0;
        boolean kisOk = Boolean.TRUE.equals(kisStatus.get("connected"));
        double failureProb = calculateFailureProbability(cpuPct, memPct, diskPct, recent1hErrors, downCount, kisOk);
        double probRounded = Math.round(failureProb * 10.0) / 10.0;
        String status = probRounded >= 70 ? "CRITICAL" : (probRounded >= 35 ? "WARNING" : "STABLE");

        metrics.put("failureProbability", probRounded);
        metrics.put("status", status);
        metrics.put("verdict", buildVerdict(cpuPct, memPct, diskPct, recent1hErrors, runningCount, containers.size(), downCount, kisOk));
        metrics.put("uptime", ManagementFactory.getRuntimeMXBean().getUptime());
        metrics.put("lastCheck", LocalDateTime.now(KST).format(DateTimeFormatter.ofPattern("HH:mm:ss")));

        return metrics;
    }

    /**
     * 필터/검색 가능한 실시간 컨테이너 로그 조회
     */
    public List<String> getFilteredLogs(String source, String level, String query, int limit) {
        String src = (source == null || source.isBlank()) ? "backend" : source.trim().toLowerCase();
        String lvl = (level == null || level.isBlank()) ? "ERROR" : level.trim().toUpperCase();
        String q = (query == null) ? "" : query.trim().toLowerCase();
        int maxLines = Math.max(10, Math.min(200, limit));

        List<String> rawLines;
        if ("collector".equals(src)) {
            rawLines = readDockerLogs("stockplus-collector-1", 400);
        } else {
            rawLines = readBackendLogLines(600);
        }

        List<String> matched = new ArrayList<>();
        for (String line : rawLines) {
            if (line == null || line.isBlank()) continue;
            if ("ERROR".equals(lvl)) {
                if (!(line.contains("ERROR") || line.contains("Exception") || line.contains("Traceback") || line.contains("Critical"))) {
                    continue;
                }
            } else if ("WARN".equals(lvl)) {
                if (!(line.contains("ERROR") || line.contains("WARN") || line.contains("Exception") || line.contains("Traceback") || line.contains("Critical"))) {
                    continue;
                }
            }
            if (!q.isEmpty() && !line.toLowerCase().contains(q)) {
                continue;
            }
            matched.add(line);
        }

        Collections.reverse(matched);
        if (matched.size() > maxLines) {
            return matched.subList(0, maxLines);
        }
        return matched;
    }

    /**
     * 화이트리스트 컨테이너 단독 재시작
     */
    public Map<String, Object> restartContainer(String containerName) {
        Map<String, Object> res = new LinkedHashMap<>();
        if (containerName == null || !ALLOWED_CONTAINERS.contains(containerName)) {
            res.put("status", "ERROR");
            res.put("message", "허용되지 않은 컨테이너입니다: " + containerName);
            return res;
        }
        try {
            log.warn(">>> [NOC] Container restart requested by admin: {}", containerName);
            if ("stockplus-backend-1".equals(containerName)) {
                new Thread(() -> {
                    try {
                        Thread.sleep(1500);
                        runCmd(Arrays.asList("docker", "restart", containerName));
                    } catch (Exception e) {
                        log.error(">>> [NOC] Delayed backend restart failed: {}", e.getMessage());
                    }
                }, "noc-restart-backend").start();
                res.put("status", "SUCCESS");
                res.put("message", containerName + " 재시작을 예약했습니다. 약 5~10초 후 새로고침하세요.");
            } else {
                String out = runCmd(Arrays.asList("docker", "restart", containerName));
                res.put("status", "SUCCESS");
                res.put("message", containerName + " 재시작 완료 (" + out.trim() + ")");
            }
        } catch (Exception e) {
            res.put("status", "ERROR");
            res.put("message", "재시작 실패: " + e.getMessage());
        }
        return res;
    }

    /**
     * Docker 빌드 캐시 안전 정리 (볼륨/컨테이너 절대 건드리지 않음)
     */
    public Map<String, Object> pruneBuildCache() {
        Map<String, Object> res = new LinkedHashMap<>();
        try {
            String out = runCmd(Arrays.asList("docker", "builder", "prune", "-af"));
            String imgOut = runCmd(Arrays.asList("docker", "image", "prune", "-f"));
            String totalLine = "정리 완료";
            for (String line : out.split("\n")) {
                if (line.trim().startsWith("Total:")) {
                    totalLine = line.trim();
                }
            }
            String imgLine = "";
            for (String line : imgOut.split("\n")) {
                if (line.toLowerCase().contains("reclaimed space")) {
                    imgLine = " / 이미지 " + line.trim();
                }
            }
            res.put("status", "SUCCESS");
            res.put("message", "Docker 빌드 캐시 정리 완료 (" + totalLine + imgLine + ")");
            res.put("dockerDf", getDockerBuildCacheInfo());
            res.put("disk", getDiskUsage());
        } catch (Exception e) {
            res.put("status", "ERROR");
            res.put("message", "빌드 캐시 정리 실패: " + e.getMessage());
        }
        return res;
    }

    /**
     * AI 로그 분석 (Gemini 연동)
     */
    public String analyzeLogWithAi(String logContent) {
        String prompt = "당신은 세계 최고의 자바 스프링 부트 및 주식 시스템 전문가입니다. " +
                "다음 로그(에러)를 분석하여 1. 원인 2. 해결 방법(코드 예시 포함) 3. 재발 방지책을 아주 친절하고 전문적인 한국어로 설명해 주세요.\n\n" +
                "대상 로그:\n" + logContent;
        try {
            return geminiService.getCompletion(prompt);
        } catch (Exception e) {
            return "AI 분석 중 오류가 발생했습니다: " + e.getMessage();
        }
    }

    /**
     * 시스템 긴급 복구 (백엔드·수집기 재시작)
     */
    public void triggerSystemRestart() {
        log.warn("!!! [Critical] System Restart Triggered by Admin !!!");
        new Thread(() -> {
            try {
                Thread.sleep(2000);
                runCmd(Arrays.asList("docker", "restart", "stockplus-collector-1"));
                runCmd(Arrays.asList("docker", "restart", "stockplus-backend-1"));
            } catch (Exception e) {
                log.error(">>> [Restart] Failed to trigger restart: {}", e.getMessage());
            }
        }).start();
    }

    private List<Map<String, Object>> getContainerStatuses() {
        Map<String, Map<String, Object>> map = new LinkedHashMap<>();
        for (String name : ALLOWED_CONTAINERS) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("name", name);
            item.put("status", "unknown");
            item.put("running", false);
            item.put("healthy", false);
            map.put(name, item);
        }
        try {
            String out = runCmd(Arrays.asList("docker", "ps", "-a", "--format", "{{.Names}}\t{{.Status}}"));
            for (String line : out.split("\n")) {
                String[] parts = line.split("\t", 2);
                if (parts.length == 2 && map.containsKey(parts[0].trim())) {
                    String st = parts[1].trim();
                    Map<String, Object> item = map.get(parts[0].trim());
                    item.put("status", st);
                    item.put("running", st.startsWith("Up"));
                    item.put("healthy", st.contains("healthy"));
                }
            }
        } catch (Exception e) {
            log.warn(">>> [Monitoring] docker ps failed: {}", e.getMessage());
        }
        return new ArrayList<>(map.values());
    }

    private Map<String, Object> getDiskUsage() {
        Map<String, Object> disk = new LinkedHashMap<>();
        try {
            File root = new File("/");
            long total = root.getTotalSpace();
            long usable = root.getUsableSpace();
            long used = Math.max(0, total - usable);
            double pct = total > 0 ? Math.round(((double) used / total) * 1000.0) / 10.0 : 0.0;
            disk.put("totalGb", Math.round(total / (1024.0 * 1024 * 1024) * 10.0) / 10.0);
            disk.put("usedGb", Math.round(used / (1024.0 * 1024 * 1024) * 10.0) / 10.0);
            disk.put("freeGb", Math.round(usable / (1024.0 * 1024 * 1024) * 10.0) / 10.0);
            disk.put("usePct", pct);
        } catch (Exception e) {
            disk.put("usePct", 0.0);
        }
        return disk;
    }

    private Map<String, Object> getDockerBuildCacheInfo() {
        Map<String, Object> info = new LinkedHashMap<>();
        try {
            String out = runCmd(Arrays.asList("docker", "system", "df", "--format", "{{.Type}}\t{{.Size}}\t{{.Reclaimable}}"));
            for (String line : out.split("\n")) {
                String[] parts = line.split("\t");
                if (parts.length >= 3) {
                    String type = parts[0].trim();
                    if ("Build Cache".equals(type)) {
                        info.put("buildCacheSize", parts[1].trim());
                        info.put("buildCacheReclaimable", parts[2].trim());
                    } else if ("Images".equals(type)) {
                        info.put("imagesSize", parts[1].trim());
                        info.put("imagesReclaimable", parts[2].trim());
                    }
                }
            }
        } catch (Exception e) {
            info.put("buildCacheSize", "-");
            info.put("buildCacheReclaimable", "-");
        }
        return info;
    }

    private List<String> readBackendLogLines(int tailCount) {
        File logFile = new File("logs/stockplus.log");
        if (!logFile.exists()) return readDockerLogs("stockplus-backend-1", tailCount);
        try {
            List<String> all = Files.readAllLines(logFile.toPath(), StandardCharsets.UTF_8);
            int from = Math.max(0, all.size() - tailCount);
            return new ArrayList<>(all.subList(from, all.size()));
        } catch (Exception e) {
            return readDockerLogs("stockplus-backend-1", tailCount);
        }
    }

    private List<String> readDockerLogs(String containerName, int tailCount) {
        try {
            String out = runCmd(Arrays.asList("docker", "logs", "--tail", String.valueOf(tailCount), containerName));
            return Arrays.asList(out.split("\n"));
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }

    private int countRecentErrorsLastHour(List<String> lines) {
        LocalDateTime cutoff = LocalDateTime.now(KST).minusHours(1);
        DateTimeFormatter fmt = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
        int count = 0;
        for (String line : lines) {
            if (line.length() >= 19) {
                try {
                    LocalDateTime ts = LocalDateTime.parse(line.substring(0, 19), fmt);
                    if (!ts.isBefore(cutoff)) count++;
                } catch (Exception ignored) {}
            }
        }
        return count;
    }

    private double calculateFailureProbability(double cpu, double mem, double diskPct, int recent1hErrors, int downCount, boolean kisOk) {
        double prob = 0.0;
        // 컨테이너 중지: 개당 +35점
        prob += downCount * 35.0;
        // KIS 토큰 비정상: +15점
        if (!kisOk) prob += 15.0;
        // 최근 1시간 내 실제 에러: 건당 +4점 (최대 32점)
        prob += Math.min(32.0, recent1hErrors * 4.0);
        // CPU 60% 초과 시 가점
        if (cpu > 60) prob += (cpu - 60) * 0.8;
        // JVM 메모리 75% 초과 시 가점
        if (mem > 75) prob += (mem - 75) * 1.0;
        // 디스크 80% 초과 시 가점
        if (diskPct > 80) prob += (diskPct - 80) * 1.2;
        return Math.min(100.0, Math.max(0.0, prob));
    }

    private String buildVerdict(double cpu, double mem, double diskPct, int err1h, int upCnt, int totalCnt, int downCnt, boolean kisOk) {
        List<String> notes = new ArrayList<>();
        if (downCnt > 0) notes.add("중지된 컨테이너 " + downCnt + "개 발견");
        if (!kisOk) notes.add("KIS API 토큰 확인 필요");
        if (err1h > 0) notes.add("최근 1시간 ERROR " + err1h + "건 감지");
        if (diskPct > 80) notes.add("디스크 사용률 높음(" + diskPct + "%)");
        if (cpu > 70) notes.add("CPU 부하 높음(" + cpu + "%)");
        if (mem > 80) notes.add("JVM 메모리 높음(" + mem + "%)");

        String summary = String.format("컨테이너 %d/%d 정상 · 최근 1시간 ERROR %d건 · CPU %.1f%% · MEM %.1f%% · 디스크 %.1f%%",
                upCnt, totalCnt, err1h, cpu, mem, diskPct);
        if (notes.isEmpty()) {
            return "정상 운영 중입니다. (" + summary + ")";
        }
        return "점검 필요: " + String.join(", ", notes) + " (" + summary + ")";
    }

    private int getActiveDbSessions() {
        try (Connection conn = dataSource.getConnection();
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery("SELECT COUNT(*) FROM information_schema.processlist")) {
            if (rs.next()) return rs.getInt(1);
        } catch (Exception e) {
            log.error(">>> [Monitoring] DB Session check failed: {}", e.getMessage());
        }
        return 0;
    }

    private Map<String, Object> getKisApiStatus() {
        Map<String, Object> status = new HashMap<>();
        try {
            String token = kisAuthService.getAccessToken();
            status.put("connected", token != null && !token.isEmpty());
            status.put("tokenHealth", token != null ? "VALID" : "INVALID");
            status.put("apiServer", "KIS-PROD");
        } catch (Exception e) {
            status.put("connected", false);
            status.put("error", e.getMessage());
        }
        return status;
    }

    private double getProcessCpuLoad() {
        if (osBean instanceof com.sun.management.OperatingSystemMXBean) {
            double load = ((com.sun.management.OperatingSystemMXBean) osBean).getProcessCpuLoad();
            return load >= 0 ? load : 0.0;
        }
        double avg = osBean.getSystemLoadAverage();
        return avg >= 0 ? Math.min(1.0, avg / Math.max(1, osBean.getAvailableProcessors())) : 0.0;
    }

    private String runCmd(List<String> cmd) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.redirectErrorStream(true);
        Process p = pb.start();
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append("\n");
            }
        }
        p.waitFor();
        return sb.toString();
    }
}
