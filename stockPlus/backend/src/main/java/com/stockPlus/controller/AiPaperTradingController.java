package com.stockPlus.controller;

import com.stockPlus.service.AiPaperTradingService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/paper-trading")
@RequiredArgsConstructor
public class AiPaperTradingController {

    private final AiPaperTradingService paperTradingService;

    @GetMapping("/dashboard")
    public Map<String, Object> getDashboard() {
        return paperTradingService.getDashboard();
    }

    @PostMapping("/run")
    public Map<String, Object> runManualCycle() {
        return paperTradingService.runManualCycle();
    }

    @PostMapping("/reset")
    public Map<String, Object> resetAccount() {
        return paperTradingService.resetAccount();
    }

    @PostMapping("/deposit")
    public Map<String, Object> depositSeed(@RequestBody Map<String, Object> payload) {
        long amount = payload.get("amount") != null ? ((Number) payload.get("amount")).longValue() : 0L;
        return paperTradingService.depositSeed(amount);
    }

    @PostMapping("/sell/{stockCode}")
    public Map<String, Object> sellHoldingNow(@PathVariable String stockCode) {
        return paperTradingService.sellHoldingNow(stockCode);
    }
}
