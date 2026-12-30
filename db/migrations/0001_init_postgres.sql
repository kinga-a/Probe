-- EdgeProbe PostgreSQL schema for EdgeOne Makers.
-- 所有语句必须可重复执行：EdgeOne 每次生产部署都会按文件名执行迁移目录中的 SQL。

CREATE TABLE IF NOT EXISTS public.admins (
  id text PRIMARY KEY,
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  auth_version integer NOT NULL DEFAULT 1,
  totp_enabled integer NOT NULL DEFAULT 0,
  totp_secret_enc text,
  totp_enabled_at bigint,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.totp_recovery_codes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id text NOT NULL REFERENCES public.admins(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at bigint,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recovery_admin ON public.totp_recovery_codes(admin_id, used_at);

CREATE TABLE IF NOT EXISTS public.mcp_tokens (
  id text PRIMARY KEY,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  scopes_json text NOT NULL DEFAULT '[]',
  enabled integer NOT NULL DEFAULT 1,
  last_used_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  revoked_at bigint
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash text PRIMARY KEY,
  admin_id text NOT NULL,
  expires_at bigint NOT NULL,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_admin ON public.sessions(admin_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON public.sessions(expires_at);

CREATE TABLE IF NOT EXISTS public.servers (
  id text PRIMARY KEY,
  name text NOT NULL,
  group_name text NOT NULL DEFAULT 'default',
  token_hash text NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  enabled integer NOT NULL DEFAULT 1,
  public_visible integer NOT NULL DEFAULT 0,
  notify_enabled integer NOT NULL DEFAULT 1,
  channel_ids_json text NOT NULL DEFAULT '[]',
  os text,
  arch text,
  hostname text,
  agent_version text,
  last_seen_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_servers_group ON public.servers(group_name);

CREATE TABLE IF NOT EXISTS public.metrics_latest (
  server_id text PRIMARY KEY REFERENCES public.servers(id) ON DELETE CASCADE,
  agent_ts bigint,
  received_at bigint NOT NULL,
  cpu_percent double precision,
  memory_percent double precision,
  memory_used_bytes double precision,
  memory_total_bytes double precision,
  swap_used_bytes double precision,
  disk_percent double precision,
  disk_used_bytes double precision,
  disk_total_bytes double precision,
  net_rx_bps double precision,
  net_tx_bps double precision,
  load_1 double precision,
  load_5 double precision,
  load_15 double precision,
  uptime_seconds double precision,
  payload_json text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.metrics_raw (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  server_id text NOT NULL REFERENCES public.servers(id) ON DELETE CASCADE,
  agent_ts bigint,
  received_at bigint NOT NULL,
  cpu_percent double precision,
  memory_percent double precision,
  disk_percent double precision,
  net_rx_bps double precision,
  net_tx_bps double precision,
  load_1 double precision,
  payload_json text NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metrics_server_time ON public.metrics_raw(server_id, received_at);

CREATE TABLE IF NOT EXISTS public.monitors (
  id text PRIMARY KEY,
  name text NOT NULL,
  url text NOT NULL,
  method text NOT NULL DEFAULT 'GET',
  interval_seconds integer NOT NULL DEFAULT 60,
  timeout_ms integer NOT NULL DEFAULT 10000,
  expected_status text NOT NULL DEFAULT '200-399',
  keyword text,
  failure_threshold integer NOT NULL DEFAULT 3,
  enabled integer NOT NULL DEFAULT 1,
  group_name text NOT NULL DEFAULT 'default',
  notify_enabled integer NOT NULL DEFAULT 1,
  channel_ids_json text NOT NULL DEFAULT '[]',
  last_checked_at bigint,
  last_success integer,
  last_latency_ms integer,
  last_status_code integer,
  last_error text,
  consecutive_failures integer NOT NULL DEFAULT 0,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monitors_group ON public.monitors(group_name);
CREATE INDEX IF NOT EXISTS idx_monitors_due ON public.monitors(enabled, last_checked_at);

CREATE TABLE IF NOT EXISTS public.check_results (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monitor_id text NOT NULL REFERENCES public.monitors(id) ON DELETE CASCADE,
  checked_at bigint NOT NULL,
  success integer NOT NULL,
  status_code integer,
  latency_ms integer,
  error text,
  source text NOT NULL DEFAULT 'local'
);
CREATE INDEX IF NOT EXISTS idx_checks_monitor_time ON public.check_results(monitor_id, checked_at);

CREATE TABLE IF NOT EXISTS public.alert_events (
  id text PRIMARY KEY,
  dedupe_key text NOT NULL,
  server_id text,
  monitor_id text,
  type text NOT NULL,
  severity text NOT NULL DEFAULT 'warning',
  status text NOT NULL DEFAULT 'firing',
  title text NOT NULL,
  message text NOT NULL,
  context_json text NOT NULL DEFAULT '{}',
  started_at bigint NOT NULL,
  resolved_at bigint,
  last_sent_at bigint,
  send_count integer NOT NULL DEFAULT 0,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_status_time ON public.alert_events(status, started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_active_dedupe
  ON public.alert_events(dedupe_key) WHERE status = 'firing';

CREATE TABLE IF NOT EXISTS public.notification_channels (
  id text PRIMARY KEY,
  type text NOT NULL,
  name text NOT NULL,
  config_json text NOT NULL,
  enabled integer NOT NULL DEFAULT 1,
  events_json text NOT NULL DEFAULT '[]',
  severities_json text NOT NULL DEFAULT '[]',
  server_ids_json text NOT NULL DEFAULT '[]',
  monitor_ids_json text NOT NULL DEFAULT '[]',
  notify_recovery integer NOT NULL DEFAULT 1,
  timeout_ms integer NOT NULL DEFAULT 10000,
  retry_count integer NOT NULL DEFAULT 1,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.notification_deliveries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_id text,
  channel_id text,
  event text NOT NULL DEFAULT 'firing',
  success integer NOT NULL,
  attempts integer NOT NULL DEFAULT 1,
  duration_ms integer,
  response text,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliveries_channel_time
  ON public.notification_deliveries(channel_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.settings (
  key text PRIMARY KEY,
  value_json text NOT NULL,
  updated_at bigint NOT NULL
);

-- 旧版本补列（全新库已包含这些列，重复执行不会报错）。
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS events_json text NOT NULL DEFAULT '[]';
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS severities_json text NOT NULL DEFAULT '[]';
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS server_ids_json text NOT NULL DEFAULT '[]';
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS monitor_ids_json text NOT NULL DEFAULT '[]';
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS notify_recovery integer NOT NULL DEFAULT 1;
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS timeout_ms integer NOT NULL DEFAULT 10000;
ALTER TABLE public.notification_channels ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 1;
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS event text NOT NULL DEFAULT 'firing';
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 1;
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS duration_ms integer;
ALTER TABLE public.servers ADD COLUMN IF NOT EXISTS notify_enabled integer NOT NULL DEFAULT 1;
ALTER TABLE public.servers ADD COLUMN IF NOT EXISTS channel_ids_json text NOT NULL DEFAULT '[]';
ALTER TABLE public.monitors ADD COLUMN IF NOT EXISTS group_name text NOT NULL DEFAULT 'default';
ALTER TABLE public.monitors ADD COLUMN IF NOT EXISTS notify_enabled integer NOT NULL DEFAULT 1;
ALTER TABLE public.monitors ADD COLUMN IF NOT EXISTS channel_ids_json text NOT NULL DEFAULT '[]';
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS totp_enabled integer NOT NULL DEFAULT 0;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS totp_secret_enc text;
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS totp_enabled_at bigint;

-- 轻量 SQL 执行入口：服务端使用 secret key 调用，以复用现有参数化后的 SQL。
-- 该函数不向 anon/authenticated 角色授权；secret key 本身已具备服务端管理权限。
CREATE OR REPLACE FUNCTION public.ep_exec(sql text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
  v_count bigint;
BEGIN
  IF sql ~* '^\s*(SELECT|WITH)\b' OR sql ~* '\mRETURNING\m' THEN
    EXECUTE format(
      'SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM (%s) t',
      sql
    ) INTO v_rows;

    RETURN jsonb_build_object(
      'rows', v_rows,
      'rowCount', jsonb_array_length(v_rows)
    );
  END IF;

  EXECUTE sql;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'rows', '[]'::jsonb,
    'rowCount', v_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ep_exec(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.ep_exec(text) TO service_role;
  END IF;
END
$$;

-- 通知 PostgREST/Data API 刷新函数缓存；不支持该通道的托管环境会忽略此通知。
NOTIFY pgrst, 'reload schema';
