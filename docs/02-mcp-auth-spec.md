# 2. MCP Auth Spec Deep Dive

## Spec Evolution: A Critical Context

The MCP auth spec has evolved significantly across its published revisions. Understanding this evolution is essential — much online content references older specs.

### 2025-03-26 Spec (Original)

- DCR was "SHOULD" for authorization servers
- PRM (RFC 9728) was not mentioned
- Fallback discovery URLs were at the root domain level
- MCP server could act as its own authorization server
- Simpler model: "the MCP server tells you where to authenticate"

### 2025-06-18 Spec

- **PRM (RFC 9728) is now MUST** for MCP servers
- **ASM (RFC 8414) is now MUST** for authorization servers
- **DCR remains SHOULD** (not MUST) for authorization servers
- **RFC 8707 Resource Indicators added as MUST** for clients
- Clear separation: MCP server is a **resource server**, not an auth server
- Token passthrough explicitly forbidden

### Latest Spec (post-SEP-991)

- **CIMD (Client ID Metadata Documents) added as SHOULD** — the new recommended client registration method
- **DCR downgraded from SHOULD to MAY** — now a backwards-compatibility fallback
- **OIDC discovery explicitly supported** as an alternative to ASM (RFC 8414)
- Client registration priority: pre-registered > CIMD > DCR > user prompt
- Auth server advertises CIMD support via `"client_id_metadata_document_supported": true`

### Why This Matters

The newer spec aligns **much better** with how Entra ID works:

| Concept | Old MCP Spec | New MCP Spec (June 2025) | Latest (post-SEP-991) | Entra Model |
|---------|-------------|--------------------------|----------------------|-------------|
| MCP server role | Could be auth server | Resource server only | Resource server only | Resource server (app registration) |
| Auth server | Same as MCP server | Separate, discovered via PRM | Separate, discovered via PRM | Entra ID (`login.microsoftonline.com`) |
| Client registration | DCR expected | DCR (SHOULD) | Pre-reg > CIMD (SHOULD) > DCR (MAY) | Pre-registration required |
| Token audience | Implicit | Explicit via RFC 8707 | Explicit via RFC 8707 | Explicit via `aud` claim |
| Auth server discovery | N/A | ASM (MUST) | ASM or OIDC discovery | OIDC discovery (fallback) |

## The Five Standards

### RFC 9728: Protected Resource Metadata (PRM)

**Role**: MCP servers MUST implement this. It's how clients discover the auth requirements.

**Endpoint**: `/.well-known/oauth-protected-resource` on the MCP server's origin.

**What it returns**:

```json
{
  "resource": "https://my-mcp-server.azurewebsites.net",
  "authorization_servers": [
    "https://login.microsoftonline.com/{tenant-id}/v2.0"
  ],
  "scopes_supported": [
    "api://my-app-id/user_impersonation"
  ]
}
```

**How it's triggered**: When the MCP server returns a `401 Unauthorized`, it MUST include a `WWW-Authenticate` header with a `resource_metadata` URL pointing to this endpoint.

```http
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata="https://my-mcp-server.azurewebsites.net/.well-known/oauth-protected-resource"
```

**On Azure**: App Service/Functions serve this automatically when you set `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES`.

### RFC 8414: Authorization Server Metadata (ASM)

**Role**: Authorization servers MUST implement this. It's how clients discover OAuth endpoints (authorize, token, etc.).

**Endpoint**: `/.well-known/oauth-authorization-server` on the authorization server's origin.

**The Entra Complication**: Entra ID does NOT host ASM at the standard well-known path. Instead, it hosts **OpenID Connect discovery** at:

```
https://login.microsoftonline.com/{tenant-id}/v2.0/.well-known/openid-configuration
```

MCP clients handle this via a fallback sequence (see [15-auth-flow-walkthrough.md](15-auth-flow-walkthrough.md)):
1. Try ASM at `/.well-known/oauth-authorization-server` -- **fails** (Entra doesn't serve this)
2. Fall back to OIDC discovery with well-known *before* path -- **fails** 
3. Try OIDC discovery with well-known *after* path -- **succeeds**

From the Azure Functions MCP tutorial: *"Microsoft Entra ID doesn't support ASM on the well-known endpoint, so the editor falls back to using the OpenID Connect metadata endpoint."*

### RFC 8707: Resource Indicators for OAuth 2.0

**Role**: MCP clients MUST include a `resource` parameter in authorization and token requests to bind the token to a specific MCP server.

**Why it matters**: Without resource indicators, a token obtained for MCP Server A could potentially be used at MCP Server B (if they share an auth server). Resource indicators ensure audience binding.

**In practice**:

```http
POST /oauth2/v2.0/token HTTP/1.1
Host: login.microsoftonline.com

grant_type=authorization_code
&code=xyz
&resource=https://my-mcp-server.azurewebsites.net
&client_id=aebc6443-996d-45c2-90f0-388ff96faa56
&code_verifier=abc123
```

Entra ID supports resource indicators — the `resource` parameter maps to the `aud` claim in the issued token.

### RFC 7591: Dynamic Client Registration (DCR)

**Role**: Authorization servers **MAY** support this (downgraded from SHOULD in the post-SEP-991 spec). Clients that don't have a pre-registered client ID and whose auth server doesn't support CIMD can register dynamically.

**Status**: Entra ID does **NOT** support DCR. This is a deliberate design choice (see [03-entra-no-dcr.md](03-entra-no-dcr.md)).

**Implication**: Every MCP client that connects to an Entra-protected MCP server must have a pre-registered app registration with a known client ID.

**Note**: DCR is now the third-priority fallback in the client registration hierarchy: pre-registered > CIMD > DCR > user prompt.

### Client ID Metadata Documents (CIMD) — SEP-991

**Role**: Authorization servers **SHOULD** support this (introduced post-June 2025 via [SEP-991](https://modelcontextprotocol.io/seps/991-enable-url-based-client-registration-using-oauth-c.md)). This is the new recommended dynamic registration method, based on `draft-ietf-oauth-client-id-metadata-document-00`.

**How it works**: The client's `client_id` is an HTTPS URL pointing to a JSON metadata document. The auth server fetches this URL to learn the client's name, redirect URIs, grant types, etc.

**Auth server advertises support**: `"client_id_metadata_document_supported": true` in OAuth AS metadata.

**Status**: Entra ID does **NOT** support CIMD. Supporting it would require Entra's auth endpoints to make outbound HTTP requests to fetch client metadata — raising SSRF, DDoS amplification, and trust-attestation concerns. See [03-entra-no-dcr.md](03-entra-no-dcr.md) for the full analysis.

## The Authorization Flow (Summary)

```
 MCP Client                    MCP Server                   Entra ID
     │                              │                           │
     │──── Initialize Request ─────▶│                           │
     │                              │                           │
     │◀─── 401 + WWW-Authenticate ──│                           │
     │     (resource_metadata URL)  │                           │
     │                              │                           │
     │──── GET /.well-known/        │                           │
     │     oauth-protected-resource─▶│                          │
     │◀─── PRM document ────────────│                           │
     │     (authorization_servers)  │                           │
     │                              │                           │
     │──── GET /.well-known/openid-configuration ──────────────▶│
     │◀─── OIDC metadata ──────────────────────────────────────│
     │     (authorize, token endpoints)                         │
     │                              │                           │
     │──── Authorization Code + PKCE ──────────────────────────▶│
     │◀─── Auth Code ──────────────────────────────────────────│
     │                              │                           │
     │──── Token Request (code + resource + code_verifier) ────▶│
     │◀─── Access Token (aud=MCP server) ──────────────────────│
     │                              │                           │
     │──── Initialize Request ─────▶│                           │
     │     + Authorization: Bearer  │                           │
     │◀─── Initialize Response ─────│                           │
     │     (capabilities, tools)    │                           │
```

See [15-auth-flow-walkthrough.md](15-auth-flow-walkthrough.md) for the detailed step-by-step with Entra-specific quirks.

## Spec Requirements Summary

### MCP Server MUST:

1. Implement PRM (RFC 9728) at `/.well-known/oauth-protected-resource`
2. Return `WWW-Authenticate` header with `resource_metadata` URL on 401
3. Validate that access tokens were issued specifically for them (audience check)
4. NOT pass through tokens to downstream resources
5. NOT accept tokens in URI query strings

### MCP Client MUST:

1. Support OAuth 2.1 authorization code flow
2. Implement PKCE
3. Implement Resource Indicators (RFC 8707) — include `resource` parameter
4. Send `Authorization: Bearer` header on every HTTP request (not just first)
5. Handle token refresh transparently

### Authorization Server MUST:

1. Implement ASM (RFC 8414) — but Entra uses OIDC discovery as fallback
2. Support PKCE

### Authorization Server SHOULD (but Entra doesn't):

1. Support CIMD (SEP-991 / `draft-ietf-oauth-client-id-metadata-document`) for URL-based client registration

### Authorization Server MAY (and Entra doesn't):

1. Support DCR (RFC 7591) for dynamic client registration

## Token Security Rules

These are explicit in the spec and critical for enterprise deployments:

| Rule | Spec Text | Enterprise Impact |
|------|-----------|-------------------|
| **No token passthrough** | "MCP servers MUST NOT pass through the token it received from the MCP client" | Must use OBO flow for downstream API calls |
| **Audience binding** | "MCP servers MUST validate that access tokens were issued specifically for them" | Check `aud` claim matches your app registration |
| **Per-request auth** | "Authorization MUST be included in every HTTP request" | Token must be cached and refreshed by client |
| **No query string tokens** | "Access tokens MUST NOT be included in the URI query string" | Prevents token leakage in logs/referrers |
| **PKCE mandatory** | "MCP clients MUST implement PKCE" | Prevents authorization code interception |
