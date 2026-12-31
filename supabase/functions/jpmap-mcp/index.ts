// Supabase Edge Function: jpmap-mcp
// Streamable HTTP MCP server for JPmap, authenticated via per-user hashed token in URL or Bearer header.
import { extractToken, handleJsonRpc, sha256Hex } from './mcp-core.mjs';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version'
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function callSupabaseRpc(supabaseUrl, serviceRoleKey, fnName, args) {
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': serviceRoleKey,
      'Authorization': `Bearer ${serviceRoleKey}`
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Supabase RPC ${fnName} failed (${res.status}): ${detail.slice(0, 200)}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? (data[0] ?? null) : data;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed. Use POST for MCP Streamable HTTP.' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server misconfigured' }, 500);
  }

  const rawToken = extractToken(req.url, req.headers.get('authorization'));
  if (!rawToken) {
    return jsonResponse({ error: 'Missing MCP token' }, 401);
  }

  let resolved;
  try {
    const tokenHash = await sha256Hex(rawToken);
    resolved = await callSupabaseRpc(supabaseUrl, serviceRoleKey, 'jpmap_mcp_resolve_token', {
      p_token_hash: tokenHash
    });
  } catch (error) {
    return jsonResponse({ error: error?.message || 'Token verification failed' }, 500);
  }

  if (!resolved?.owner_id) {
    return jsonResponse({ error: 'Invalid or revoked MCP token' }, 401);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  const store = {
    load: (ownerId: string) =>
      callSupabaseRpc(supabaseUrl, serviceRoleKey, 'jpmap_mcp_load_for_owner', { p_owner_id: ownerId }),
    save: (ownerId: string, payload: unknown, expectedVersion: number) =>
      callSupabaseRpc(supabaseUrl, serviceRoleKey, 'jpmap_mcp_save_for_owner', {
        p_owner_id: ownerId,
        p_payload: payload,
        p_expected_version: expectedVersion
      })
  };

  const ctx = { store, ownerId: resolved.owner_id };

  if (Array.isArray(body)) {
    const responses = [];
    for (const msg of body) {
      const reply = await handleJsonRpc(msg, ctx);
      if (reply !== null) responses.push(reply);
    }
    if (!responses.length) return new Response(null, { status: 202, headers: CORS_HEADERS });
    return jsonResponse(responses, 200);
  }

  const reply = await handleJsonRpc(body, ctx);
  if (reply === null) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  return jsonResponse(reply, 200);
});
