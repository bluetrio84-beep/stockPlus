package com.stockPlus.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.List;
import java.util.Map;

@Mapper
public interface AiPaperTradingMapper {
    Map<String, Object> findAccount(@Param("usrId") String usrId);
    void insertAccount(@Param("usrId") String usrId, @Param("initialCash") long initialCash);
    void resetAccount(@Param("usrId") String usrId, @Param("initialCash") long initialCash);
    void addSeed(@Param("usrId") String usrId, @Param("amount") long amount);
    void updateAccountOnTrade(@Param("usrId") String usrId,
                              @Param("cashDelta") long cashDelta,
                              @Param("realizedDelta") long realizedDelta,
                              @Param("feeDelta") long feeDelta,
                              @Param("isWin") int isWin);

    List<Map<String, Object>> findHoldings(@Param("usrId") String usrId);
    Map<String, Object> findHolding(@Param("usrId") String usrId, @Param("stockCode") String stockCode);
    void upsertHolding(@Param("usrId") String usrId,
                       @Param("stockCode") String stockCode,
                       @Param("stockName") String stockName,
                       @Param("quantity") int quantity,
                       @Param("avgPrice") double avgPrice);
    void deleteHolding(@Param("usrId") String usrId, @Param("stockCode") String stockCode);
    void deleteAllHoldings(@Param("usrId") String usrId);

    void insertTrade(@Param("usrId") String usrId,
                     @Param("stockCode") String stockCode,
                     @Param("stockName") String stockName,
                     @Param("side") String side,
                     @Param("quantity") int quantity,
                     @Param("price") double price,
                     @Param("totalAmount") long totalAmount,
                     @Param("fee") long fee,
                     @Param("realizedPnl") long realizedPnl,
                     @Param("reason") String reason);
    List<Map<String, Object>> findRecentTrades(@Param("usrId") String usrId, @Param("limit") int limit);
    void deleteAllTrades(@Param("usrId") String usrId);

    void insertLog(@Param("usrId") String usrId,
                   @Param("marketSummary") String marketSummary,
                   @Param("actionSummary") String actionSummary);
    List<Map<String, Object>> findRecentLogs(@Param("usrId") String usrId, @Param("limit") int limit);
    void deleteAllLogs(@Param("usrId") String usrId);

    List<Map<String, Object>> findCandidateStocks();
    List<Map<String, Object>> findTopAiLeadersForKis();
    String getKisAutoTradeYn();
    void updateKisAutoTradeYn(@Param("yn") String yn);

    void upsertKisDailyPerformance(@Param("tradeDate") String tradeDate,
                                   @Param("totalAssets") long totalAssets,
                                   @Param("cashBalance") long cashBalance,
                                   @Param("stockEvalTotal") long stockEvalTotal,
                                   @Param("purchaseTotal") long purchaseTotal,
                                   @Param("evalPnl") long evalPnl,
                                   @Param("dailyPnl") long dailyPnl,
                                   @Param("dailyReturnRate") double dailyReturnRate,
                                   @Param("cumReturnRate") double cumReturnRate,
                                   @Param("holdingsCount") int holdingsCount);

    List<Map<String, Object>> findKisDailyPerformance(@Param("startDate") String startDate,
                                                      @Param("endDate") String endDate);

    Map<String, Object> findLatestKisDailyBefore(@Param("tradeDate") String tradeDate);
}
