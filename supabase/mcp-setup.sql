-- Run once in Supabase SQL Editor after supabase/setup.sql.
-- Adds per-user hashed MCP tokens and service_role helpers for the jpmap-mcp Edge Function.
BEGIN;

CREATE TABLE IF NOT EXISTS public.jpmap_mcp_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  label text NOT NULL DEFAULT 'ChatGPT / vector',
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS jpmap_mcp_tokens_owner_active_idx
  ON public.jpmap_mcp_tokens (owner_id, created_at DESC)
  WHERE revoked_at IS NULL;

ALTER TABLE public.jpmap_mcp_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jpmap_mcp_tokens FROM PUBLIC, anon, authenticated;

-- Authenticated user RPCs: manage only their own MCP tokens (hashes only; plaintext never stored).
CREATE OR REPLACE FUNCTION public.jpmap_create_mcp_token(p_label text, p_token_hash text)
RETURNS TABLE (id uuid, label text, created_at timestamptz, last_used_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_label text := left(btrim(COALESCE(p_label, '')), 60);
  v_active_count integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR v_owner IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid token hash' USING ERRCODE = '22023';
  END IF;
  IF v_label = '' THEN
    v_label := 'AI 助理';
  END IF;
  SELECT count(*) INTO v_active_count
    FROM public.jpmap_mcp_tokens
    WHERE owner_id = v_owner AND revoked_at IS NULL;
  IF v_active_count >= 10 THEN
    RAISE EXCEPTION '最多同时保留 10 个有效 MCP 链接，请先吊销不再使用的链接' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    INSERT INTO public.jpmap_mcp_tokens(owner_id, label, token_hash)
    VALUES (v_owner, v_label, p_token_hash)
    RETURNING jpmap_mcp_tokens.id, jpmap_mcp_tokens.label, jpmap_mcp_tokens.created_at, jpmap_mcp_tokens.last_used_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.jpmap_list_mcp_tokens()
RETURNS TABLE (id uuid, label text, created_at timestamptz, last_used_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = '' AS $$
DECLARE
  v_owner uuid := auth.uid();
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR v_owner IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT t.id, t.label, t.created_at, t.last_used_at
    FROM public.jpmap_mcp_tokens AS t
    WHERE t.owner_id = v_owner AND t.revoked_at IS NULL
    ORDER BY t.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.jpmap_revoke_mcp_token(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_updated integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR v_owner IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.jpmap_mcp_tokens
    SET revoked_at = now()
    WHERE id = p_id AND owner_id = v_owner AND revoked_at IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- Edge Function (service_role only) RPCs: resolve token hash and perform version-checked writes.
CREATE OR REPLACE FUNCTION public.jpmap_mcp_resolve_token(p_token_hash text)
RETURNS TABLE (owner_id uuid, token_id uuid, label text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' AS $$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  RETURN QUERY
    UPDATE public.jpmap_mcp_tokens AS t
    SET last_used_at = now()
    WHERE t.token_hash = p_token_hash AND t.revoked_at IS NULL
    RETURNING t.owner_id, t.id, t.label;
END;
$$;

CREATE OR REPLACE FUNCTION public.jpmap_mcp_load_for_owner(p_owner_id uuid)
RETURNS SETOF public.jpmap_trips
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = '' AS $$
  SELECT * FROM public.jpmap_trips WHERE owner_id = p_owner_id;
$$;

CREATE OR REPLACE FUNCTION public.jpmap_mcp_save_for_owner(
  p_owner_id uuid,
  p_payload jsonb,
  p_expected_version bigint
)
RETURNS SETOF public.jpmap_trips
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' AS $$
BEGIN
  IF p_owner_id IS NULL THEN
    RAISE EXCEPTION 'Owner required' USING ERRCODE = '22023';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_payload->'places') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_payload->'flights') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_payload->'works') IS DISTINCT FROM 'array'
     OR octet_length(p_payload::text) > 2000000 THEN
    RAISE EXCEPTION 'Invalid itinerary payload' USING ERRCODE = '22023';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 0 THEN
    RAISE EXCEPTION 'Invalid version' USING ERRCODE = '22023';
  END IF;
  IF p_expected_version = 0 THEN
    RETURN QUERY INSERT INTO public.jpmap_trips(owner_id, payload)
      VALUES (p_owner_id, p_payload) ON CONFLICT (owner_id) DO NOTHING
      RETURNING *;
  ELSE
    RETURN QUERY UPDATE public.jpmap_trips
      SET payload = p_payload, version = version + 1, updated_at = now()
      WHERE owner_id = p_owner_id AND version = p_expected_version
      RETURNING *;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.jpmap_create_mcp_token(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.jpmap_list_mcp_tokens() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.jpmap_revoke_mcp_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.jpmap_create_mcp_token(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.jpmap_list_mcp_tokens() TO authenticated;
GRANT EXECUTE ON FUNCTION public.jpmap_revoke_mcp_token(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.jpmap_mcp_resolve_token(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.jpmap_mcp_load_for_owner(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.jpmap_mcp_save_for_owner(uuid, jsonb, bigint) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.jpmap_mcp_resolve_token(text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.jpmap_mcp_load_for_owner(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.jpmap_mcp_save_for_owner(uuid, jsonb, bigint) TO service_role;
  END IF;
END $$;

COMMIT;
