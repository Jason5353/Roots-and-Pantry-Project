-- Totals for producers: how families used each deal, per day. No person or family is stored.
CREATE TABLE deal_stats (
  day TEXT NOT NULL,           -- YYYY-MM-DD (UK)
  producer_id TEXT NOT NULL,
  deal_id TEXT NOT NULL,
  event TEXT NOT NULL,         -- seen | code | till | shop
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, deal_id, event)
);
CREATE INDEX deal_stats_producer ON deal_stats (producer_id, day);
