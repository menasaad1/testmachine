-- Core invariant checks for wallet and merchant balances, and daily wrapper cap.
ALTER TABLE "customer_wallets"
ADD CONSTRAINT "customer_wallets_points_balance_non_negative"
CHECK ("points_balance" >= 0),
ADD CONSTRAINT "customer_wallets_plays_balance_non_negative"
CHECK ("plays_balance" >= 0),
ADD CONSTRAINT "customer_wallets_lifetime_points_non_negative"
CHECK ("lifetime_points_earned" >= 0);

ALTER TABLE "merchants"
ADD CONSTRAINT "merchants_balance_non_negative"
CHECK ("balance_minor" >= 0);

ALTER TABLE "customer_daily_stats"
ADD CONSTRAINT "customer_daily_stats_wrapper_cap"
CHECK ("wrappers_redeemed_count" >= 0 AND "wrappers_redeemed_count" <= 20);
