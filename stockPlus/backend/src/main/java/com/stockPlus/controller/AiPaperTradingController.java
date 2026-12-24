package com.stockPlus.controller;

import com.stockPlus.service.AiPaperTradingService;
import com.stockPlus.service.KisVtsTradeService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/paper-trading")
@RequiredArgsConstructor
public class AiPaperTradingController {

    private final AiPaperTradingService paperTradingService;
    private final KisVtsTradeService kisVtsTradeService;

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

    @GetMapping("/kis/dashboard")
    public Map<String, Object> getKisVtsDashboard() {
        return kisVtsTradeService.getDashboard();
    }

    @PostMapping("/kis/order")
    public Map<String, Object> placeKisVtsOrder(@RequestBody Map<String, Object> payload) {
        String stockCode = payload.get("stockCode") != null ? String.valueOf(payload.get("stockCode")) : "";
        String side = payload.get("side") != null ? String.valueOf(payload.get("side")) : "BUY";
        int qty = payload.get("qty") != null ? ((Number) payload.get("qty")).intValue() : 0;
        long price = payload.get("price") != null ? ((Number) payload.get("price")).longValue() : 0L;
        String ordDvsn = payload.get("ordDvsn") != null ? String.valueOf(payload.get("ordDvsn")) : "01";
        return kisVtsTradeService.placeOrder(stockCode, side, qty, price, ordDvsn, true);
    }

    @PostMapping("/kis/auto-toggle")
    public Map<String, Object> toggleKisAutoTrade(@RequestBody Map<String, Object> payload) {
        boolean enabled = Boolean.TRUE.equals(payload.get("enabled"));
        return kisVtsTradeService.setAutoTradeEnabled(enabled);
    }

    @PostMapping("/kis/buy-hold-toggle")
    public Map<String, Object> toggleKisBuyHold(@RequestBody Map<String, Object> payload) {
        boolean hold = Boolean.TRUE.equals(payload.get("hold"));
        return kisVtsTradeService.setBuyHoldEnabled(hold);
    }

    @PostMapping("/kis/run")
    public Map<String, Object> runKisAutoTradeNow() {
        return kisVtsTradeService.runAutoTradeCycle(true);
    }

    @PostMapping("/kis/stock-style")
    public Map<String, Object> changeKisStockStyle(@RequestBody Map<String, Object> payload) {
        String stockCode = payload.get("stockCode") != null ? String.valueOf(payload.get("stockCode")) : "";
        String style = payload.get("style") != null ? String.valueOf(payload.get("style")) : "SWING";
        return kisVtsTradeService.setStockStyle(stockCode, style);
    }

    @PostMapping("/kis/rebalance-styles")
    public Map<String, Object> rebalanceKisStyles() {
        return kisVtsTradeService.rebalanceExistingStyles();
    }

    @GetMapping("/kis/daily-history")
    public List<Map<String, Object>> getKisDailyHistory(
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate) {
        return kisVtsTradeService.getDailyHistory(startDate, endDate);
    }
}
