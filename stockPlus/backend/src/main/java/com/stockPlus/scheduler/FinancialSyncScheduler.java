package com.stockPlus.scheduler;

import com.stockPlus.mapper.AdminMapper;
import com.stockPlus.service.KisStockService;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * 평일 장 마감 후 보유/관심/주도주 및 당해 연도 미수집 종목의 재무 데이터를 자동 동기화합니다.
 */
@Component
@RequiredArgsConstructor
public class FinancialSyncScheduler {

    private static final Logger log = LoggerFactory.getLogger(FinancialSyncScheduler.class);

    private final AdminMapper adminMapper;
    private final KisStockService kisStockService;

    @Scheduled(cron = "0 30 16 * * MON-FRI")
    public void scheduledFinancialSync() {
        int synced = syncPriorityFinancials();
        log.info("[FinancialSync] Daily batch completed. syncedStocks={}", synced);
    }

    public int syncPriorityFinancials() {
        List<String> targets = adminMapper.findFinancialSyncTargets();
        if (targets == null || targets.isEmpty()) return 0;

        int successCount = 0;
        for (String code : targets) {
            try {
                List<Map<String, Object>> list = kisStockService.fetchFinancials(code)
                        .block(Duration.ofSeconds(8));
                if (list != null && !list.isEmpty()) {
                    for (Map<String, Object> f : list) {
                        adminMapper.insertFinancials(f);
                    }
                    successCount++;
                }
                Thread.sleep(120);
            } catch (Exception e) {
                log.debug("[FinancialSync] Skip {} due to: {}", code, e.getMessage());
            }
        }
        return successCount;
    }
}
