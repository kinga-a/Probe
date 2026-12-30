-- 服务器账单、到期提醒和手动流量配额信息。
-- 所有字段均可空/有默认值；不配置账单或流量时不影响监控主流程。

CREATE TABLE IF NOT EXISTS public.server_service_info (
  server_id text PRIMARY KEY REFERENCES public.servers(id) ON DELETE CASCADE,
  provider text,
  billing_amount double precision,
  billing_currency text NOT NULL DEFAULT 'CNY',
  billing_cycle text NOT NULL DEFAULT 'monthly',
  due_at bigint,
  reminder_days integer NOT NULL DEFAULT 7,
  auto_renew integer NOT NULL DEFAULT 0,
  billing_note text,
  traffic_quota_bytes double precision,
  traffic_used_bytes double precision,
  traffic_rx_bytes double precision,
  traffic_tx_bytes double precision,
  traffic_reset_day integer NOT NULL DEFAULT 1,
  traffic_mode text NOT NULL DEFAULT 'both',
  traffic_alert_percent integer NOT NULL DEFAULT 85,
  traffic_period_start bigint,
  traffic_updated_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_service_info_due
  ON public.server_service_info(due_at);

CREATE INDEX IF NOT EXISTS idx_service_info_traffic
  ON public.server_service_info(traffic_quota_bytes, traffic_used_bytes);
