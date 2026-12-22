-- StockPlus Database Schema (39 Live Tables)
-- Synced from production DB (excluding temporary backup tables)
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `ai_daily_report` (
  `report_date` date NOT NULL,
  `content` text NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`report_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ai_next_leaders` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `stock_code` varchar(10) DEFAULT NULL,
  `stock_name` varchar(100) DEFAULT NULL,
  `total_score` decimal(5,2) DEFAULT NULL,
  `algo_score` decimal(5,2) DEFAULT NULL,
  `lstm_score` decimal(5,2) DEFAULT NULL,
  `tcn_score` decimal(5,2) DEFAULT NULL,
  `xgb_score` decimal(5,2) DEFAULT NULL,
  `patchtst_score` decimal(5,2) DEFAULT '50.00',
  `ensemble_score` decimal(5,2) DEFAULT NULL,
  `reason` varchar(255) DEFAULT NULL,
  `feedback_tag` varchar(20) DEFAULT NULL,
  `captured_at` datetime DEFAULT NULL,
  `hit_result` varchar(10) DEFAULT 'PENDING',
  `is_top10` char(1) DEFAULT 'N',
  `price_at_recom` decimal(15,2) DEFAULT '0.00',
  `price_after_3d` decimal(15,2) DEFAULT '0.00',
  `smart_money_score` decimal(5,2) DEFAULT '0.00' COMMENT 'ìŠ¤ë§ˆíŠ¸ë¨¸ë‹ˆìœ ìž…ì ìˆ˜',
  PRIMARY KEY (`id`),
  KEY `idx_captured` (`captured_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ai_paper_account` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `usr_id` varchar(50) NOT NULL,
  `initial_cash` bigint NOT NULL DEFAULT '10000000',
  `cash_balance` bigint NOT NULL DEFAULT '10000000',
  `realized_pnl` bigint NOT NULL DEFAULT '0',
  `total_trades` int NOT NULL DEFAULT '0',
  `win_trades` int NOT NULL DEFAULT '0',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `total_fees` bigint NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `usr_id` (`usr_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ai_paper_holdings` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `usr_id` varchar(50) NOT NULL,
  `stock_code` varchar(20) NOT NULL,
  `stock_name` varchar(100) NOT NULL,
  `quantity` int NOT NULL DEFAULT '0',
  `avg_price` double NOT NULL DEFAULT '0',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_usr_stock` (`usr_id`,`stock_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ai_paper_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `usr_id` varchar(50) NOT NULL,
  `market_summary` text,
  `action_summary` varchar(255) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ai_paper_trades` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `usr_id` varchar(50) NOT NULL,
  `stock_code` varchar(20) NOT NULL,
  `stock_name` varchar(100) NOT NULL,
  `side` varchar(10) NOT NULL,
  `quantity` int NOT NULL,
  `price` double NOT NULL,
  `total_amount` bigint NOT NULL,
  `realized_pnl` bigint DEFAULT '0',
  `reason` text,
  `traded_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `fee` bigint NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ai_prediction` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `target_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `prediction_score` float DEFAULT NULL,
  `signal_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_target_time` (`target_name`,`created_at`),
  KEY `idx_target_id_desc` (`target_name`,`id` DESC),
  KEY `idx_created_target` (`created_at`,`target_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_usage_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `usr_id` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `request_type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `model_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `prompt_tokens` int DEFAULT NULL,
  `completion_tokens` int DEFAULT NULL,
  `total_tokens` int DEFAULT NULL,
  `captured_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `collector_config` (
  `id` int NOT NULL,
  `collect_interval` int DEFAULT '600',
  `is_running` tinyint(1) DEFAULT '1',
  `current_mode` varchar(20) DEFAULT 'NORMAL',
  `last_heartbeat` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `error_msg` text,
  `total_collected_count` int DEFAULT '0',
  `success_count` int DEFAULT '0',
  `fail_count` int DEFAULT '0',
  `avg_latency_ms` int DEFAULT '0',
  `ai_strategy_mode` varchar(20) DEFAULT 'STABLE',
  `collect_on_weekend` char(1) DEFAULT 'N',
  `collect_on_holiday` char(1) DEFAULT 'Y',
  `weight_lstm` decimal(4,2) DEFAULT '0.20',
  `weight_tcn` decimal(4,2) DEFAULT '0.20',
  `weight_xgb` decimal(4,2) DEFAULT '0.60',
  `weight_patchtst` decimal(4,2) DEFAULT '0.25',
  `tuning_reason` text,
  `kis_auto_trade_yn` char(1) NOT NULL DEFAULT 'N' COMMENT 'KIS 모의투자 자동매매 여부(Y/N)',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `collector_hourly_stats` (
  `stat_hour` varchar(13) NOT NULL,
  `row_count` int DEFAULT '0',
  `avg_latency_ms` int DEFAULT '0',
  PRIMARY KEY (`stat_hour`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `collector_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `log_level` varchar(10) DEFAULT NULL,
  `message` text,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `company_financials` (
  `stock_code` varchar(10) NOT NULL,
  `report_year` int NOT NULL,
  `report_code` varchar(10) NOT NULL,
  `revenue` bigint DEFAULT '0',
  `op_profit` bigint DEFAULT '0',
  `net_income` bigint DEFAULT '0',
  `roe` decimal(10,2) DEFAULT '0.00',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`stock_code`,`report_year`,`report_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `daily_short_selling` (
  `stock_code` varchar(10) NOT NULL,
  `bsop_date` date NOT NULL,
  `short_cntg_qty` bigint DEFAULT '0',
  `short_ratio` decimal(5,2) DEFAULT '0.00',
  `short_cntg_amt` bigint DEFAULT '0',
  `total_short_cntg_qty` bigint DEFAULT '0',
  `total_short_ratio` decimal(5,2) DEFAULT '0.00',
  `total_short_amt` bigint DEFAULT '0',
  `avg_short_price` decimal(15,2) DEFAULT '0.00',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `short_balance` bigint DEFAULT '0' COMMENT 'ê³µë§¤ë„ìž”ê³ ì£¼ìˆ˜',
  `short_amt_ratio` decimal(5,2) DEFAULT '0.00' COMMENT 'ë‹¹ì¼ ê³µë§¤ë„ ê±°ëž˜ëŒ€ê¸ˆ ë¹„ì¤‘',
  `total_short_amt_ratio` decimal(5,2) DEFAULT '0.00' COMMENT 'ëˆ„ì  ê³µë§¤ë„ ê±°ëž˜ëŒ€ê¸ˆ ë¹„ì¤‘',
  PRIMARY KEY (`stock_code`,`bsop_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `daily_stock_investor` (
  `stock_code` varchar(10) NOT NULL,
  `bsop_date` char(8) NOT NULL,
  `close_price` decimal(15,2) DEFAULT NULL,
  `individual_net_buy` bigint DEFAULT NULL,
  `foreign_net_buy` bigint DEFAULT NULL,
  `institution_net_buy` bigint DEFAULT NULL,
  `volume` bigint DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`stock_code`,`bsop_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `holdings` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_code` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `quantity` int NOT NULL DEFAULT '0',
  `avg_price` decimal(15,2) NOT NULL DEFAULT '0.00',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_holding_user_stock` (`USRID`,`stock_code`),
  CONSTRAINT `holdings_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `industry_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `industry_name` varchar(100) DEFAULT NULL,
  `change_rate` decimal(5,2) DEFAULT NULL,
  `trade_volume` bigint DEFAULT NULL,
  `trade_amount` bigint DEFAULT '0',
  `captured_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_industry_time` (`industry_name`,`captured_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `industry_quotes` (
  `industry_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_rate` decimal(5,2) DEFAULT NULL,
  `lead_stocks` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `detail_url` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `rising_count` int DEFAULT '0',
  `falling_count` int DEFAULT '0',
  `steady_count` int DEFAULT '0',
  `top_stocks` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `trade_volume` bigint DEFAULT '0',
  `trade_amount` bigint DEFAULT '0',
  PRIMARY KEY (`industry_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `market_holidays` (
  `id` int NOT NULL AUTO_INCREMENT,
  `holiday_date` date NOT NULL,
  `holiday_name` varchar(100) NOT NULL,
  `holiday_year` int NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `holiday_date` (`holiday_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `market_index_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `index_name` varchar(20) DEFAULT NULL,
  `index_value` decimal(10,2) DEFAULT NULL,
  `change_val` decimal(10,2) DEFAULT NULL,
  `change_rate` decimal(10,2) DEFAULT NULL,
  `captured_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_index_name` (`index_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `market_themes` (
  `theme_name` varchar(100) NOT NULL,
  `link` varchar(255) DEFAULT NULL,
  `lead_stocks` varchar(255) DEFAULT NULL,
  `trade_amount` bigint DEFAULT '0',
  `avg_change_rate` decimal(5,2) DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `trade_volume` bigint DEFAULT '0',
  PRIMARY KEY (`theme_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `monitoring_queue` (
  `stock_code` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `priority` int DEFAULT '1',
  `added_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `last_collected_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`stock_code`),
  KEY `idx_priority` (`priority`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `news_item` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `title` varchar(500) NOT NULL,
  `link` varchar(500) NOT NULL,
  `description` text,
  `pub_date` datetime DEFAULT NULL,
  `is_ai_summarized` tinyint(1) DEFAULT '0',
  `ai_summary` text,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `usrid` varchar(50) NOT NULL DEFAULT 'admin',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_news_item_link` (`link`),
  KEY `idx_news_usrid` (`usrid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RSS 뉴스 아이템';

CREATE TABLE IF NOT EXISTS `notification_log` (
  `id` int NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `message` text COLLATE utf8mb4_unicode_ci,
  `type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `is_read` tinyint(1) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `USRID` (`USRID`),
  CONSTRAINT `notification_log_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `program_trading` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `stock_code` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `sell_qty` bigint DEFAULT NULL,
  `buy_qty` bigint DEFAULT NULL,
  `net_buy_qty` bigint DEFAULT NULL,
  `captured_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_code_time` (`stock_code`,`captured_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `real_estate_market_summary` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `base_date` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_type` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `period_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'WEEKLY',
  `nation_rate` decimal(6,3) NOT NULL,
  `capital_rate` decimal(6,3) NOT NULL,
  `seoul_rate` decimal(6,3) NOT NULL,
  `gyeonggi_rate` decimal(6,3) NOT NULL,
  `incheon_rate` decimal(6,3) NOT NULL,
  `local_rate` decimal(6,3) NOT NULL,
  `summary_text` text COLLATE utf8mb4_unicode_ci,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_source_date` (`source_type`,`base_date`),
  KEY `idx_summary_period` (`source_type`,`period_type`,`base_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `real_estate_transactions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `trade_date` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'ê³„ì•½ì¼ìž',
  `complex_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'ì•„íŒŒíŠ¸ ë‹¨ì§€ëª…',
  `region_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'ì‹œêµ°êµ¬ ìë©´ë™',
  `area_m2` decimal(6,2) NOT NULL COMMENT 'ì „ìš©ë©´ì ',
  `floor` int NOT NULL COMMENT 'ì¸µìˆ˜',
  `price_krw` bigint NOT NULL COMMENT 'ê±°ëž˜ê¸ˆì•¡(ë§Œì›)',
  `prev_price_krw` bigint DEFAULT '0' COMMENT 'ì§ì „ê±°ëž˜ê¸ˆì•¡(ë§Œì›)',
  `diff_krw` bigint DEFAULT '0' COMMENT 'ë³€ë™ê¸ˆì•¡(ë§Œì›)',
  `diff_rate` decimal(6,2) DEFAULT '0.00' COMMENT 'ë³€ë™ë¥ (%)',
  `trade_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'ì‹ ê³ ê°€' COMMENT 'ì‹ ê³ ê°€ / ìƒìŠ¹ê±°ëž˜ / í•˜ë½ê±°ëž˜',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_trade_type` (`trade_type`,`trade_date`),
  KEY `idx_diff_krw` (`diff_krw`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `real_estate_weekly_trend` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `source_type` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'KB / REB',
  `period_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'WEEKLY',
  `base_date` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'ê¸°ì¤€ì¼ìž ë˜ëŠ” ì£¼ì°¨',
  `region_name` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'ì§€ì—­ëª…',
  `region_type` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'ì „êµ­ / ìˆ˜ë„ê¶Œ / ì„œìš¸ / ê²½ê¸° / ì¸ì²œ / 5ëŒ€ê´‘ì—­ì‹œ / ì§€ë°©',
  `fluctuation_rate` decimal(6,3) NOT NULL COMMENT 'ë§¤ë§¤ê°€ê²© ì¦ê°ë¥ (%)',
  `jeonse_rate` decimal(6,3) DEFAULT '0.000' COMMENT 'ì „ì„¸ê°€ê²© ì¦ê°ë¥ (%)',
  `rank_no` int DEFAULT '0' COMMENT 'ìˆœìœ„',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_source_type_date` (`source_type`,`base_date`,`region_type`),
  KEY `idx_rate` (`fluctuation_rate`),
  KEY `idx_source_period_date` (`source_type`,`period_type`,`base_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_analysis_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_code` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `analysis_result` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `USRID` (`USRID`),
  CONSTRAINT `stock_analysis_log_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_intraday_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `stock_code` varchar(10) NOT NULL,
  `price` decimal(15,2) DEFAULT NULL,
  `volume` bigint DEFAULT NULL,
  `market_cap` bigint DEFAULT NULL,
  `captured_at` datetime NOT NULL,
  `rsi` float DEFAULT NULL,
  `ma5` decimal(15,2) DEFAULT NULL,
  `ma20` decimal(15,2) DEFAULT NULL,
  `ma60` decimal(15,2) DEFAULT NULL,
  `bb_upper` decimal(15,2) DEFAULT NULL,
  `bb_lower` decimal(15,2) DEFAULT NULL,
  `is_golden_cross` tinyint(1) DEFAULT '0',
  `macd` float DEFAULT NULL,
  `macd_signal` float DEFAULT NULL,
  `macd_hist` float DEFAULT NULL,
  `stoch_k` float DEFAULT NULL,
  `stoch_d` float DEFAULT NULL,
  `env_upper` decimal(15,2) DEFAULT NULL,
  `env_lower` decimal(15,2) DEFAULT NULL,
  `obv` bigint DEFAULT '0',
  `program_net_buy` bigint DEFAULT '0' COMMENT 'í”„ë¡œê·¸ëž¨ìˆœë§¤ìˆ˜',
  PRIMARY KEY (`id`),
  KEY `idx_stock_time` (`stock_code`,`captured_at`),
  KEY `idx_captured_at` (`captured_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `stock_master` (
  `stock_code` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `market_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `exchange_code` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `index_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `industry_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `h52_price` decimal(15,2) DEFAULT '0.00',
  `l52_price` decimal(15,2) DEFAULT '0.00',
  `market_cap` bigint DEFAULT '0',
  PRIMARY KEY (`stock_code`,`exchange_code`),
  KEY `idx_stock_name` (`stock_name`),
  KEY `idx_market_type` (`market_type`),
  KEY `idx_market_cap` (`market_cap` DESC),
  KEY `idx_industry_name` (`industry_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_rankings` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `ranking_type` varchar(20) DEFAULT NULL,
  `rank_val` int DEFAULT NULL,
  `stock_code` varchar(10) DEFAULT NULL,
  `stock_name` varchar(100) DEFAULT NULL,
  `captured_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `stock_supply_demand` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `stock_code` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `current_price` int DEFAULT '0',
  `volume` bigint DEFAULT '0',
  `foreign_net_buy` bigint DEFAULT NULL,
  `top_brokers` text COLLATE utf8mb4_unicode_ci,
  `execution_strength` decimal(6,2) DEFAULT NULL,
  `captured_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `foreign_20d` bigint DEFAULT '0',
  `foreign_60d` bigint DEFAULT '0',
  `institution_net_buy` bigint DEFAULT '0',
  `foreign_5d` bigint DEFAULT '0',
  `institution_5d` bigint DEFAULT '0',
  `institution_20d` bigint DEFAULT '0',
  `institution_60d` bigint DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_code_time` (`stock_code`,`captured_at`),
  KEY `idx_captured_at` (`captured_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `trade_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_code` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `trade_date` date NOT NULL,
  `quantity` int NOT NULL,
  `price` decimal(15,2) NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `USRID` (`USRID`),
  CONSTRAINT `trade_history_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_keyword` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) NOT NULL,
  `keyword` varchar(100) NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `user_market_insight` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `insight_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'GENERAL',
  `insight_text` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `USRID` (`USRID`),
  CONSTRAINT `user_market_insight_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_note` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `ref_code` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `stock_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `title` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `content` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `category` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'GENERAL',
  `is_important` tinyint(1) DEFAULT '0',
  `view_count` int DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `USRID` (`USRID`),
  CONSTRAINT `user_note_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `USRNAME` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `password` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone_number` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `role` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'USER',
  `useyn` char(1) COLLATE utf8mb4_unicode_ci DEFAULT 'Y',
  PRIMARY KEY (`USRID`),
  UNIQUE KEY `phone_number` (`phone_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `watchlist` (
  `USRID` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_code` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `exchange_code` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `group_id` int NOT NULL DEFAULT '1',
  `is_favorite` tinyint(1) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`USRID`,`stock_code`,`group_id`),
  KEY `idx_usrid_group` (`USRID`,`group_id`),
  CONSTRAINT `watchlist_ibfk_1` FOREIGN KEY (`USRID`) REFERENCES `users` (`USRID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `youtube_feeds` (
  `video_id` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `usr_id` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `stock_code` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `stock_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `title` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thumbnail_url` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `channel_name` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `view_count_str` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `published_at` datetime DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`video_id`,`usr_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `kis_daily_performance` (
  `trade_date` date NOT NULL,
  `total_assets` bigint NOT NULL DEFAULT '0',
  `cash_balance` bigint NOT NULL DEFAULT '0',
  `stock_eval_total` bigint NOT NULL DEFAULT '0',
  `purchase_total` bigint NOT NULL DEFAULT '0',
  `eval_pnl` bigint NOT NULL DEFAULT '0',
  `daily_pnl` bigint NOT NULL DEFAULT '0',
  `daily_return_rate` decimal(10,2) NOT NULL DEFAULT '0.00',
  `cum_return_rate` decimal(10,2) NOT NULL DEFAULT '0.00',
  `holdings_count` int NOT NULL DEFAULT '0',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`trade_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS `macro_economic_calendar` (
  `event_key` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `event_date` date NOT NULL,
  `event_time_kst` varchar(24) COLLATE utf8mb4_unicode_ci DEFAULT '',
  `category` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `title` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `impact` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'MEDIUM',
  `source` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'RULE',
  `forecast` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT '',
  `previous` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT '',
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`event_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
