-- 域名注册、续费金额与 TLS 证书到期档案。
-- 第一期以手动维护为主；monitor_id 仅用于关联 HTTP 拨测详情。

CREATE TABLE IF NOT EXISTS public.domain_assets (
  id text PRIMARY KEY,
  domain text NOT NULL UNIQUE,
  registrar text,
  registrar_expires_at bigint,
  renewal_amount double precision,
  renewal_currency text NOT NULL DEFAULT 'CNY',
  renewal_cycle text NOT NULL DEFAULT 'yearly',
  auto_renew integer NOT NULL DEFAULT 0,
  reminder_days integer NOT NULL DEFAULT 30,
  cert_expires_at bigint,
  cert_issuer text,
  cert_source text NOT NULL DEFAULT 'manual',
  monitor_id text REFERENCES public.monitors(id) ON DELETE SET NULL,
  note text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_domain_assets_registrar_expiry
  ON public.domain_assets(registrar_expires_at);

CREATE INDEX IF NOT EXISTS idx_domain_assets_cert_expiry
  ON public.domain_assets(cert_expires_at);

CREATE INDEX IF NOT EXISTS idx_domain_assets_monitor
  ON public.domain_assets(monitor_id);
