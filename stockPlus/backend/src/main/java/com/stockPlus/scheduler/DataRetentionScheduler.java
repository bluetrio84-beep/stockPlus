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
        int archived = archiveClosingProgramFlowBeforeDelete();
        int histDeleted = 0;
        if (archived < 0) {
            log.error(">>> [Retention] Aborting stock_intraday_history deletion because program flow archive failed!");
        } else {
            histDeleted = deleteInChunks(
                    "DELETE FROM stock_intraday_history WHERE captured_at < DATE_SUB(NOW(), INTERVAL 365 DAY) LIMIT " + CHUNK_SIZE
            );
        }
        try {
            if (histDeleted > 0) {
                jdbcTemplate.execute("ANALYZE TABLE stock_intraday_history, daily_stock_investor");
            }
        } catch (Exception e) {
            log.warn(">>> [Retention] ANALYZE TABLE skipped: {}", e.getMessage());
        }
        log.info(">>> [Retention] Weekly cleanup finished: archived={} rows, collector_logs={} rows, stock_intraday_history={} rows", archived, logsDeleted, histDeleted);
    }

    /**
     * [v59.1] 365일 이전 장중 틱 삭제 전 일별 마감 program_net_buy/종가/거래량/OBV 영구 백업
     */
    private int archiveClosingProgramFlowBeforeDelete() {
        try {
            jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS daily_program_archive (
                    stock_code VARCHAR(16) NOT NULL,
                    bsop_date CHAR(8) NOT NULL,
                    close_price DOUBLE DEFAULT 0,
                    volume BIGINT DEFAULT 0,
                    program_net_buy DOUBLE DEFAULT 0,
                    obv DOUBLE DEFAULT 0,
                    archived_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (stock_code, bsop_date),
                    KEY idx_dpa_date (bsop_date)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            """);
            return jdbcTemplate.update("""
                INSERT INTO daily_program_archive (stock_code, bsop_date, close_price, volume, program_net_buy, obv)
                SELECT h.stock_code, DATE_FORMAT(h.captured_at, '%Y%m%d') AS bsop_date,
                       COALESCE(h.price, 0), COALESCE(h.volume, 0), COALESCE(h.program_net_buy, 0), COALESCE(h.obv, 0)
                FROM stock_intraday_history h
                INNER JOIN (
                    SELECT MAX(id) AS max_id
                    FROM stock_intraday_history
                    WHERE captured_at < DATE_SUB(NOW(), INTERVAL 365 DAY)
                    GROUP BY stock_code, DATE(captured_at)
                ) t ON h.id = t.max_id
                ON DUPLICATE KEY UPDATE
                    close_price = VALUES(close_price),
                    volume = VALUES(volume),
                    program_net_buy = VALUES(program_net_buy),
                    obv = VALUES(obv)
            """);
        } catch (Exception e) {
            log.error(">>> [Retention] Program flow archive failed: {}", e.getMessage());
            return -1;
        }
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
