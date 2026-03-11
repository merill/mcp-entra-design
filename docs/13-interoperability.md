# 13. Interoperability

## Cross-Platform: Same MCP Server, Multiple Clients

The enterprise scenario: you build one MCP server and need it to work with VS Code (developers), Foundry (autonomous agents), and Copilot Studio (user-facing bots).

### What Each Client Needs

| Client | OAuth Flow | Client ID | Token Type | Key Requirement |
|--------|-----------|-----------|------------|-----------------|
| **VS Code** | Authorization code + PKCE | `aebc6443-...` (pre-registered) | Delegated | Pre-authorization (no consent UI for MCP) |
| **AI Foundry** | `client_credentials` | Agent identity appId | App-only | App role assignment (`MCP.Access`) |
| **Copilot Studio** | Authorization code (Manual OAuth) | Your registered appId | Delegated | Redirect URI registration |
| **Custom desktop** | Authorization code + PKCE | Your registered appId | Delegated | User consent or pre-authorization |

### Server-Side Configuration for All Clients

Your MCP server's Entra app registration needs:

**1. Delegated scope** (for VS Code, Copilot Studio, custom clients):

```json
{
  "api": {
    "oauth2PermissionScopes": [{
      "value": "user_impersonation",
      "type": "User",
      "adminConsentDisplayName": "Access MCP tools"
    }]
  }
}
```

**2. App role** (for Foundry agents, service-to-service):

```json
{
  "appRoles": [{
    "value": "MCP.Access",
    "allowedMemberTypes": ["Application"],
    "displayName": "MCP Access"
  }]
}
```

**3. Pre-authorized applications**:

```json
{
  "api": {
    "preAuthorizedApplications": [
      {
        "appId": "aebc6443-996d-45c2-90f0-388ff96faa56",
        "delegatedPermissionIds": ["<user-impersonation-scope-id>"]
      }
    ]
  }
}
```

**4. EasyAuth `allowedClientApplications`** — all client IDs:

```json
{
  "validation": {
    "allowedClientApplications": [
      "aebc6443-996d-45c2-90f0-388ff96faa56",
      "<copilot-studio-client-id>",
      "<foundry-agent-identity-id>"
    ]
  }
}
```

### Token Differentiation in Your Code

Your MCP server can determine who's calling by inspecting the token:

```python
def get_caller_type(claims: dict) -> str:
    if "scp" in claims:
        # Delegated token (user present)
        return f"user:{claims['name']} via {claims['azp']}"
    elif "roles" in claims:
        # App-only token (no user)
        return f"agent:{claims['azp']} roles:{claims['roles']}"
    else:
        return "unknown"
```

## Custom MCP Clients

### Registering a Custom Client for the Graph MCP Server

1. Register an Entra app (single tenant)
2. Add redirect URI for your client type
3. In API permissions, add **delegated** permissions for the Microsoft MCP Server:
   - Select the `MCP.*` scopes you need (e.g., `MCP.User.Read.All`)
4. Grant admin consent
5. Run:

```powershell
Grant-EntraBetaMCPServerPermission `
  -ApplicationId "<your-client-app-id>" `
  -Scopes "MCP.User.Read.All", "MCP.Mail.Read"
```

### Registering a Custom Client for Your Own MCP Server

1. Register an Entra app
2. Add redirect URI
3. In API permissions, add delegated permission for your MCP server's `user_impersonation` scope
4. Add the client's appId to your MCP server's `allowedClientApplications` in EasyAuth
5. Optionally pre-authorize the client in "Expose an API"

## Cross-Vendor: Non-Microsoft MCP Clients

### Can Claude Desktop, Cursor, etc. Connect to Entra-Protected MCP Servers?

**Yes, but with adaptations:**

### Challenge 1: No DCR or CIMD

Most open-source MCP clients expect to use CIMD (URL-based client IDs, per SEP-991) or DCR to register with the authorization server. Entra doesn't support either.

**Adaptation**: The client must either:
- Be pre-configured with a client ID (admin provides it)
- Allow users to enter client ID and tenant info in settings

### Challenge 2: OIDC Discovery Path

Entra's well-known endpoint is at a different path than what ASM (RFC 8414) specifies. MCP clients must support the fallback:

1. Try `/.well-known/oauth-authorization-server` -> 404
2. Try OIDC discovery with well-known before path -> 404
3. Try OIDC discovery with well-known after path -> Success

**Adaptation**: Clients that only try step 1 will fail. They need the full fallback sequence. The TypeScript MCP SDK implements this.

### Challenge 3: Resource Indicators

Entra supports RFC 8707, but the client must include the `resource` parameter in auth/token requests.

**Adaptation**: Clients must include `resource=<MCP-server-URI>` in requests. Many newer clients do this per the 2025-06-18 spec.

### Challenge 4: Pre-Registration

Each non-Microsoft client needs an Entra app registration. This is a one-time admin task per client type, per tenant.

### Practical Configuration for Claude Desktop

```json
// Claude Desktop config (hypothetical)
{
  "mcpServers": {
    "contoso-tools": {
      "url": "https://contoso-mcp.azurewebsites.net/mcp",
      "transport": "streamable-http",
      "auth": {
        "type": "oauth2",
        "clientId": "<registered-app-id-for-claude>",
        "tenantId": "<contoso-tenant-id>",
        "scope": "api://<mcp-server-app-id>/user_impersonation"
      }
    }
  }
}
```

## Multi-Server Token Management

### The Scenario

An agent connects to 3 MCP servers, each with different auth:

```
Agent
├── MCP Server A (Graph MCP Server)
│   audience: e8c77dc2-69b3-43f4-bc51-3213c9d915b4
│   scopes: MCP.User.Read.All, MCP.Mail.Read
│
├── MCP Server B (Custom HR Server)
│   audience: api://hr-server-app-id
│   scopes: api://hr-server-app-id/user_impersonation
│
└── MCP Server C (External GitHub MCP)
    auth: GitHub PAT in Authorization header
```

### How Tokens Are Managed

Each MCP server is a separate OAuth resource. The agent must:

1. **Separate token per server**: Each server has a different audience (`aud`). Tokens are not interchangeable.
2. **Resource parameter**: `resource=<server-URI>` in auth/token requests binds the token to the specific server.
3. **Independent refresh**: Each token has its own expiry. Refresh independently.
4. **Mixed auth types**: Some servers use OAuth (Entra), others use API keys. The agent handles each independently.

### MSAL Token Cache Key

MSAL caches tokens by: `(account, client_id, authority, resource/scopes)`. Each MCP server results in a separate cache entry:

```
Cache entries:
  (user@contoso.com, aebc6443..., contoso-tenant, MCP.User.Read.All) → token for Graph MCP
  (user@contoso.com, aebc6443..., contoso-tenant, api://hr-server/user_imp) → token for HR MCP
```

### Foundry Multi-Server Configuration

Each MCP server is a separate tool connection:

```python
# Each MCP server has its own auth config
connections = [
    {
        "name": "graph-mcp",
        "target": "https://mcp.svc.cloud.microsoft/enterprise",
        "authType": "OAuthIdentityPassthrough",
    },
    {
        "name": "hr-mcp",
        "target": "https://hr-mcp.contoso.com/mcp",
        "authType": "AgenticIdentityToken",
        "audience": "api://hr-server-app-id"
    },
    {
        "name": "github-mcp",
        "target": "https://github-mcp.example.com/mcp",
        "authType": "ApiKey",
        "key": "<from-key-vault>"
    }
]
```

### Copilot Studio Multi-Server

Each MCP server is added separately through the wizard, each with its own auth configuration. The platform manages separate OAuth connections per server internally.

## Interoperability Gaps

| Gap | Impact | Workaround |
|-----|--------|-----------|
| No DCR/CIMD in Entra | Non-Microsoft clients need manual registration | Admin registers app, provides client ID to user |
| No ASM in Entra | Clients must support OIDC discovery fallback | TypeScript MCP SDK handles this; other SDKs may not |
| ServiceIdentity can't use preAuthorizedApplications | Agent identity auth requires app role pattern | Use app roles + allowedClientApplications |
| Graph MCP Server is delegated-only | Foundry agents (unattended) can't use it | Call Graph API directly for agent-only scenarios |
| Copilot Studio DCR modes don't work with Entra | 2 of 3 OAuth sub-types are incompatible | Use Manual OAuth mode |

## Key Takeaway

> **Interoperability in MCP + Entra requires intentional multi-client design.** Your MCP server should support both delegated and app-only auth from day one. List all expected client IDs in `allowedClientApplications`. Pre-authorize interactive clients. Use app roles for agent identities. And accept that non-Microsoft clients will need admin-provisioned credentials — the convenience of CIMD/DCR is traded for enterprise governance.
