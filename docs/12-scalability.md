# 12. Scalability Patterns

## Multi-Tenant MCP Servers

### The Scenario

You build an MCP server that needs to serve users from multiple Entra tenants — e.g., an ISV offering MCP tools to their customers, or a shared service within a conglomerate.

### Architecture

```
Tenant A users ──┐
                  │     ┌──────────────────────┐
Tenant B users ──┼────▶│ Multi-Tenant MCP      │
                  │     │ Server                │
Tenant C users ──┘     │ (App Reg: multi-tenant)│
                        └──────────┬───────────┘
                                   │
                    ┌──────────────┴──────────────┐
                    │         Entra ID             │
                    │ Authority: /organizations    │
                    │ Token iss varies per tenant  │
                    └─────────────────────────────┘
```

### Setup

1. **App Registration**: Set supported account types to **"Accounts in any organizational directory"**

2. **Authority**: Use `https://login.microsoftonline.com/organizations` (not a specific tenant ID)

3. **PRM Document**: Use a generic authorization server reference or dynamically resolve per-tenant:

```json
{
  "resource": "https://my-mcp-server.example.com",
  "authorization_servers": [
    "https://login.microsoftonline.com/organizations/v2.0"
  ],
  "scopes_supported": ["api://my-app-id/user_impersonation"]
}
```

4. **Issuer Validation**: The token's `iss` claim varies per tenant. You MUST validate:

```typescript
// Validate issuer contains the tenant ID from the token
function validateIssuer(token: JwtPayload): boolean {
  const tenantId = token.tid;
  const expectedIssuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;
  return token.iss === expectedIssuer;
}
```

5. **Tenant Allowlist**: Maintain a list of onboarded tenant IDs:

```typescript
const ALLOWED_TENANTS = new Set([
  'tenant-a-guid',
  'tenant-b-guid',
  // Add tenants as they onboard
]);

function validateTenant(token: JwtPayload): boolean {
  return ALLOWED_TENANTS.has(token.tid);
}
```

### Service Principal Provisioning

When a user from Tenant B first signs into your multi-tenant app, Entra creates a **service principal** in Tenant B. Tenant B's admin can:
- Review and approve the service principal
- Apply conditional access policies
- Grant admin consent for the required scopes

### Multi-Tier Consent

If your MCP server calls downstream APIs (e.g., Graph), use `knownClientApplications` to bundle consent:

```json
{
  "knownClientApplications": ["<mcp-client-app-id>"]
}
```

### How the Graph MCP Server Handles Multi-Tenancy

The Graph MCP Server is inherently multi-tenant — it's Microsoft-hosted and accepts tokens from any Entra tenant. The token's `tid` claim determines which tenant's data to query. The MCP server acts as a delegated proxy — the user's permissions and tenant context flow through the token.

## Multi-Agent Architectures

### Multiple Agents, Same MCP Server

When several agents call the same MCP server:

**Distinguishing agents in tokens**:
- Each agent has a different `client_id` / `azp` claim
- For agent identities: different `sub` (service principal ID)
- For delegated flows: same `sub` (user) but different `azp` (MCP client)

**Distinguishing agents in logs**:
- `Mcp-Session-Id` header (unique per session)
- `client_id` from the bearer token
- APIM subscription key (if using APIM gateway)

### Agent-to-Agent (A2A) Alongside MCP

MCP (agent-to-tool) and A2A (agent-to-agent) are complementary:

| | MCP | A2A |
|--|-----|-----|
| **Purpose** | Call a tool | Delegate to another agent |
| **Model** | Client-server, tool schemas exposed | Peer-to-peer, agents are opaque |
| **Transport** | JSON-RPC 2.0, Streamable HTTP | JSON-RPC 2.0, HTTP(S) |
| **Discovery** | PRM (RFC 9728) | Agent Cards |
| **When to use** | Agent needs to call an API/database | Agent needs to delegate a sub-task |

### Chain of Agents: Identity Propagation

**Scenario**: Agent A -> Agent B -> MCP Server

```
User ──(delegated)──▶ Agent A ──(OBO)──▶ Agent B ──(OBO)──▶ MCP Server
                       azp: A             azp: B             validates aud
                       sub: user          sub: user          sub: user
```

**Key rule from MCP spec**: MCP servers MUST NOT pass through tokens. Each hop must exchange the incoming token for a new one scoped to the next resource:

1. Agent A receives user's delegated token (aud: Agent A)
2. Agent A uses OBO to get token for Agent B (aud: Agent B)
3. Agent B uses OBO to get token for MCP Server (aud: MCP Server)
4. Each token has different `aud` but same `sub` (user identity propagates)

**What you can audit**: At each hop, the `azp` (authorized party) changes, showing which agent made which call. The `sub` remains constant, showing the original user throughout.

## Token Caching Strategies

### Per-Request Authorization

The MCP spec requires `Authorization: Bearer` on **every HTTP request**, even within the same session. Tokens must be cached and refreshed efficiently.

### Caching by Client Type

| Client Type | Recommended Cache | Details |
|-------------|-------------------|---------|
| **Desktop/CLI** (public client) | Encrypted file cache | Use `Microsoft.Identity.Client.Extensions.Msal` — macOS Keychain, Linux Keyring, Windows DPAPI |
| **Web app** (confidential client) | Distributed cache (Redis + in-memory L1) | Use `Microsoft.Identity.Web.TokenCache` with L1/L2 architecture |
| **Service daemon** (confidential) | In-memory | `CacheOptions.EnableSharedCacheOptions` for < 100K tenants |

### Cache Sizing

- ~7KB per user (access + refresh + ID tokens)
- ~2-3KB per app-only token per tenant per downstream resource
- Multi-tenant MCP server serving 1,000 tenants calling 2 downstream APIs: ~6MB for app tokens

### Token Refresh in Long-Running Sessions

MCP sessions can be long-lived. Access tokens expire (typically 1 hour for Entra). The MCP client must:

1. **Proactively refresh**: MSAL refreshes tokens 5 minutes before expiry
2. **Handle 401**: If a token expired mid-session, re-authenticate and retry
3. **Session survival**: The `Mcp-Session-Id` is separate from the auth token. Sessions survive token refresh.

### Multi-Tenant Caching Bug

When using `/organizations` authority: MSAL caches tokens keyed by tenant. If you call `/organizations` again for a subsequent token (instead of the tenant-specific endpoint), it misses the cache and triggers re-auth.

**Fix**: After initial sign-in, use the tenant-specific endpoint for subsequent token requests:

```typescript
// First call: use /organizations
const result = await msalApp.acquireTokenInteractive({ authority: '/organizations' });

// Subsequent calls: use tenant-specific endpoint from the token
const tenantId = result.account.tenantId;
const silentResult = await msalApp.acquireTokenSilent({
  authority: `https://login.microsoftonline.com/${tenantId}`,
  account: result.account
});
```

## Stateless vs Stateful MCP Servers

### Stateless (`stateless_http=True`)

- Server does NOT assign `Mcp-Session-Id`
- Each request is independent — no server-side session state
- **Scaling**: Trivial — any instance handles any request (round-robin)
- **Limitations**: No server-initiated messages, no resumability, no SSE streams
- **Best for**: Simple tool-serving, read-heavy workloads, Functions/serverless

### Stateful (Session-Based)

- Server returns `Mcp-Session-Id` in `InitializeResult`
- Client includes session ID in all subsequent requests
- **Scaling**: Requires session affinity or externalized session state
- **Capabilities**: Full MCP features — server push, resumability, multiple SSE streams
- **Best for**: Conversational agents, long-running tasks, server-push scenarios

### Session Management at Scale

For stateful servers behind a load balancer:

| Approach | Pros | Cons |
|----------|------|------|
| **Session affinity** (sticky sessions) | Simple, no external state | Uneven load distribution, failover breaks sessions |
| **Externalized state** (Redis) | Any instance serves any request | Redis dependency, serialization overhead |
| **Hybrid** (in-memory + Redis) | Fast reads, resilient | Complexity of L1/L2 consistency |

Session ID requirements: globally unique, cryptographically secure (UUID or JWT), visible ASCII only.

### APIM as Scaling Layer

APIM in front of your MCP server provides:
- **Rate limiting**: Per-client, per-subscription, or per-IP
- **Caching**: Cache tool responses to reduce backend load
- **Load balancing**: Backend pools with round-robin or priority routing
- **Self-hosted gateway**: Deploy at the edge for hybrid scenarios

## Key Takeaway

> **Scalability for MCP servers is primarily a token management and session management problem.** Multi-tenancy requires careful issuer validation and tenant allowlisting. Multi-agent requires distinguishing callers via token claims. Token caching is critical for long-running sessions. And the stateless vs stateful choice determines your entire scaling architecture — default to stateless unless you specifically need server-push capabilities.
