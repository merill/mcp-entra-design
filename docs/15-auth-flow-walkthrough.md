# 15. MCP Auth Flow Walkthrough

## The Complete Flow: VS Code -> Entra-Protected MCP Server

This walkthrough traces every HTTP request in the auth flow when VS Code connects to an MCP server hosted on Azure App Service with EasyAuth v2 and PRM.

### Prerequisites

- MCP server deployed on App Service with EasyAuth v2
- PRM enabled (`WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES` set)
- VS Code client ID (`aebc6443-996d-45c2-90f0-388ff96faa56`) added to allowed clients

---

## Step 1: Client Sends Initialize Request (No Token)

```http
POST https://my-mcp-server.azurewebsites.net/mcp HTTP/1.1
Content-Type: application/json
MCP-Protocol-Version: 2025-06-18

{
  "jsonrpc": "2.0",
  "method": "initialize",
  "id": 1,
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": { "name": "vscode", "version": "1.95.0" }
  }
}
```

**What happens**: No `Authorization` header. EasyAuth intercepts and rejects.

---

## Step 2: Server Returns 401 with PRM Pointer

```http
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata="https://my-mcp-server.azurewebsites.net/.well-known/oauth-protected-resource"
```

**What happens**: EasyAuth returns 401 (because `unauthenticatedClientAction: Return401`). The `WWW-Authenticate` header tells the client where to find the Protected Resource Metadata.

---

## Step 3: Client Fetches PRM Document

```http
GET https://my-mcp-server.azurewebsites.net/.well-known/oauth-protected-resource HTTP/1.1
```

**Response**:

```json
{
  "resource": "https://my-mcp-server.azurewebsites.net",
  "authorization_servers": [
    "https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0"
  ],
  "scopes_supported": [
    "api://a1b2c3d4-e5f6-7890-abcd-ef1234567890/user_impersonation"
  ]
}
```

**What happens**: This endpoint is exempt from auth (by design). The client now knows:
- The authorization server is Entra ID (specific tenant)
- The required scope is `user_impersonation` on the MCP server's app

---

## Step 4: Client Tries Authorization Server Metadata (ASM)

```http
GET https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0/.well-known/oauth-authorization-server HTTP/1.1
```

**Response**: `404 Not Found`

**What happens**: Entra ID does NOT host ASM at the RFC 8414 well-known path. The client falls back.

---

## Step 5: Client Tries OIDC Discovery (Well-Known Before Path)

```http
GET https://login.microsoftonline.com/.well-known/openid-configuration/contoso.onmicrosoft.com/v2.0 HTTP/1.1
```

**Response**: `404 Not Found`

**What happens**: OIDC discovery with the well-known segment inserted before the path doesn't work for Entra either. The client tries the next fallback.

---

## Step 6: Client Tries OIDC Discovery (Well-Known After Path)

```http
GET https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0/.well-known/openid-configuration HTTP/1.1
```

**Response**: `200 OK`

```json
{
  "authorization_endpoint": "https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/authorize",
  "token_endpoint": "https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token",
  "issuer": "https://login.microsoftonline.com/{tenant-id}/v2.0",
  "jwks_uri": "https://login.microsoftonline.com/contoso.onmicrosoft.com/discovery/v2.0/keys",
  "scopes_supported": ["openid", "profile", "email", "offline_access"],
  "response_types_supported": ["code", "id_token", "code id_token"],
  "grant_types_supported": ["authorization_code", "client_credentials", "refresh_token"],
  "code_challenge_methods_supported": ["S256"]
}
```

**What happens**: Success! The client now has the authorize and token endpoints.

> **From the Azure Functions MCP tutorial**: *"Microsoft Entra ID doesn't support ASM on the well-known endpoint, so the editor falls back to using the OpenID Connect metadata endpoint."*

---

## Step 7: Client Initiates Authorization Code Flow with PKCE

VS Code opens a browser window:

```
https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/authorize
  ?client_id=aebc6443-996d-45c2-90f0-388ff96faa56
  &response_type=code
  &redirect_uri=http://localhost:PORT/callback
  &scope=api://a1b2c3d4/user_impersonation offline_access
  &resource=https://my-mcp-server.azurewebsites.net
  &code_challenge=BASE64URL(SHA256(code_verifier))
  &code_challenge_method=S256
  &state=random_state_value
```

**What happens**:
- `client_id` is VS Code's pre-registered app ID
- `scope` includes the MCP server's `user_impersonation` scope
- `resource` (RFC 8707) binds the token to the specific MCP server
- `code_challenge` (PKCE) protects against auth code interception
- User signs in (or SSO if already authenticated)

### Consent

If the client is **pre-authorized** (`preAuthorizedApplications`), no consent prompt appears. Otherwise:
- If user consent is allowed: user sees consent dialog
- If admin consent required: user sees "needs admin approval" error
- See [10-consent-patterns.md](10-consent-patterns.md) for details

---

## Step 8: Entra Returns Authorization Code

After successful sign-in:

```http
HTTP/1.1 302 Found
Location: http://localhost:PORT/callback
  ?code=0.AAAA...authorization_code...
  &state=random_state_value
```

---

## Step 9: Client Exchanges Code for Token

```http
POST https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token HTTP/1.1
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code
&code=0.AAAA...authorization_code...
&client_id=aebc6443-996d-45c2-90f0-388ff96faa56
&redirect_uri=http://localhost:PORT/callback
&code_verifier=original_code_verifier
&resource=https://my-mcp-server.azurewebsites.net
```

**Response**:

```json
{
  "access_token": "eyJ0eXAi...",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "0.AAAA...",
  "scope": "api://a1b2c3d4/user_impersonation"
}
```

**The access token contains**:

```json
{
  "aud": "api://a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "iss": "https://login.microsoftonline.com/{tenant-id}/v2.0",
  "sub": "user-object-id",
  "name": "Jane Developer",
  "scp": "user_impersonation",
  "azp": "aebc6443-996d-45c2-90f0-388ff96faa56",
  "tid": "contoso-tenant-id",
  "exp": 1700000000,
  "iat": 1699996400
}
```

---

## Step 10: Client Retries Initialize with Bearer Token

```http
POST https://my-mcp-server.azurewebsites.net/mcp HTTP/1.1
Content-Type: application/json
Authorization: Bearer eyJ0eXAi...
MCP-Protocol-Version: 2025-06-18

{
  "jsonrpc": "2.0",
  "method": "initialize",
  "id": 1,
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": { "name": "vscode", "version": "1.95.0" }
  }
}
```

**What happens**: EasyAuth validates the token:
- ✅ Issuer matches configured tenant
- ✅ Audience matches app registration
- ✅ Client ID is in `allowedClientApplications`
- ✅ Token not expired
- ✅ Signature valid (via JWKS)

Token passes validation. Request reaches your MCP server code.

---

## Step 11: Server Returns Capabilities

```http
HTTP/1.1 200 OK
Content-Type: application/json
Mcp-Session-Id: sess_abc123  (if stateful)

{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2025-06-18",
    "serverInfo": { "name": "my-mcp-server", "version": "1.0.0" },
    "capabilities": {
      "tools": { "listChanged": false }
    }
  }
}
```

**Connection established.** The MCP client can now list tools and invoke them.

---

## Step 12: Subsequent Requests (Token on Every Request)

```http
POST https://my-mcp-server.azurewebsites.net/mcp HTTP/1.1
Authorization: Bearer eyJ0eXAi...
Mcp-Session-Id: sess_abc123

{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "id": 2,
  "params": {
    "name": "search_database",
    "arguments": { "query": "quarterly revenue" }
  }
}
```

The `Authorization` header is included on **every request**, even within the same session.

---

## Alternative Flow: Foundry Agent (client_credentials)

For agent identity auth, the flow is simpler (no user interaction):

```
Agent Service                           Entra ID
    │                                      │
    │── POST /token                       ─▶│
    │   grant_type=client_credentials       │
    │   client_id=<agent-identity-id>       │
    │   client_secret=<agent-secret>        │
    │   scope=api://<mcp-server>/.default   │
    │                                      │
    │◀── access_token (roles: MCP.Access) ──│
    │                                      │
    │── POST /mcp + Bearer token ─────────▶ MCP Server
    │◀── Tool results ────────────────────── MCP Server
```

No PRM discovery needed — the agent already knows the auth server and audience. The token contains `roles: ["MCP.Access"]` instead of `scp: "user_impersonation"`.

---

## Timing Summary

| Step | Duration | Notes |
|------|----------|-------|
| Steps 1-3 (401 + PRM) | ~200ms | Two round trips to MCP server |
| Steps 4-6 (discovery) | ~300ms | Three attempts, two fail (expected) |
| Step 7 (user sign-in) | 2-30 seconds | Depends on SSO, MFA, consent |
| Steps 8-9 (code exchange) | ~200ms | One round trip to Entra |
| Step 10 (authenticated init) | ~100ms | One round trip to MCP server |
| **Total first connection** | **~3-31 seconds** | Dominated by user interaction |
| **Subsequent requests** | **~100ms each** | Token cached, no auth prompts |
