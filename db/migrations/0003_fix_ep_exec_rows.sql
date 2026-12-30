-- 修复 ep_exec 对 SELECT/WITH/RETURNING 结果集的判断。
-- PostgreSQL 正则中的 \b 表示退格符，不能作为 PCRE 风格的单词边界；
-- 使用 POSIX 字符类和空白边界，确保查询通过 jsonb 聚合返回 rows。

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
  IF sql ~* '^[[:space:]]*(SELECT|WITH)([[:space:]]|$)'
     OR sql ~* 'RETURNING[[:space:]]' THEN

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

NOTIFY pgrst, 'reload schema';
