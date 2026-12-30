package com.stockPlus.scheduler;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * [v56.8] 대용량 시계열/로그 테이블 자동 보관(Retention) 스케줄러
 * - 매주 일요일 04:10 KST (완전 유휴 시간) 청크 단위 안전 삭제 (DB 락 최소화)
 *   1) collector_logs: 30일 이전 로그 삭제
 *   2) stock_intraday_history: 365일 이전 장중 틱 삭제 + ANALYZE TABLE
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class DataRetentionScheduler {

    private final JdbcTemplate jdbcTemplate;
    private static final int CHUNK_SIZE = 50_000;
    private static final int MAX_CHUNKS_PER_RUN = 100;

    @Scheduled(cron = "0 10 4 * * SUN", zone = "Asia/Seoul")
    public void cleanupOldData() {
        log.info(">>> [Retention] Weekly cleanup started (collector_logs 30d, stock_intraday_history 365d)...");
        int logsDeleted = deleteInChunks(
                "DELETE FROM collector_logs WHERE created_at < DATE_SUB(NOW(), INTERVAL 30 DAY) LIMIT " + CHUNK_SIZE
        );
        int histDeleted = deleteInChunks(
                "DELETE FROM stock_intraday_history WHERE captured_at < DATE_SUB(NOW(), INTERVAL 365 DAY) LIMIT " + CHUNK_SIZE
        );
        try {
            if (histDeleted > 0) {
                jdbcTemplate.execute("ANALYZE TABLE stock_intraday_history, daily_stock_investor");
            }
        } catch (Exception e) {
            log.warn(">>> [Retention] ANALYZE TABLE skipped: {}", e.getMessage());
        }
        log.info(">>> [Retention] Weekly cleanup finished: collector_logs={} rows, stock_intraday_history={} rows", logsDeleted, histDeleted);
    }

    private int deleteInChunks(String sql) {
        int total = 0;
        for (int i = 0; i < MAX_CHUNKS_PER_RUN; i++) {
            try {
                int deleted = jdbcTemplate.update(sql);
                total += deleted;
                if (deleted < CHUNK_SIZE) {
                    break;
                }
                Thread.sleep(200);
            } catch (Exception e) {
                log.warn(">>> [Retention] Chunk delete aborted: {}", e.getMessage());
                break;
            }
        }
        return total;
    }
}
