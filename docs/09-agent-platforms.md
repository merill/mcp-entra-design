# 9. Agent Platform Comparison

## Overview

Three Microsoft platforms can act as **MCP clients** — connecting agents to remote MCP servers. Each has different auth capabilities and use cases.

| Platform | MCP Client? | Auth Methods | User Context | Primary Scenario |
|----------|-------------|-------------|--------------|------------------|
| **Azure AI Foundry** | Yes | 5 methods | Attended + Unattended | Building custom AI agents |
| **Copilot Studio** | Yes | 3 methods (None, API Key, OAuth) | Attended (user-facing bots) | Low-code agent builder |
| **Agent 365** | Yes (consumer) | Entra app permissions | Attended (M365 users) | M365-integrated agents |

## Azure AI Foundry

### MCP Auth Methods (5 total)

| Method | Flow | User Context Persists? | Use Case |
|--------|------|----------------------|----------|
| **Key-based** | API key in header | No | Simple auth, third-party servers |
| **Entra agent identity** | `client_credentials` with `ServiceIdentity` | No | Per-agent scoped access |
| **Entra project managed identity** | `client_credentials` with managed identity | No | Shared project-level access |
| **OAuth identity passthrough (managed)** | OBO / delegated | Yes | User-context tools (access user's data) |
| **OAuth identity passthrough (custom)** | Custom OAuth with user token | Yes | Non-Entra IdPs |
| **Unauthenticated** | None | No | Public MCP servers |

### Agent Identity Method (Recommended for Entra-Protected MCP Servers)

Configuration via Azure portal or REST API:

```json
{
  "properties": {
    "authType": "AgenticIdentityToken",
    "category": "RemoteTool",
    "target": "https://my-mcp-server.azurewebsites.net/mcp/mcp",
    "audience": "api://my-mcp-server-app-id"
  }
}
```

**How it works**:
1. When the agent invokes an MCP tool, Foundry requests an access token from Entra ID
2. The token is scoped to the `audience` (your MCP server's app ID URI)
3. The token is sent as `Authorization: Bearer` to the MCP server
4. Your MCP server (EasyAuth) validates the token

**Identity lifecycle**:
- Unpublished agents share a project-level identity
- Published agents get a unique, dedicated identity
- **After publishing, RBAC permissions must be reassigned** to the new identity

### Custom Headers Pattern

Foundry also supports passing tokens as custom headers per-run:

```python
# Python SDK
from azure.ai.projects import AIProjectClient

client = AIProjectClient(credential=credential, endpoint=endpoint)

# Pass auth token per-run
run = client.agents.create_run(
    agent_id=agent_id,
    thread_id=thread_id,
    tool_resources={
        "mcp_server_label": {
            "headers": {
                "Authorization": f"Bearer {access_token}"
            }
        }
    }
)
```

This is useful when:
- You obtain tokens yourself (e.g., via managed identity or user delegation)
- The MCP server uses non-standard auth (API keys, custom tokens)
- You need per-request dynamic credentials

## Copilot Studio

### MCP Auth Types (3 + sub-options)

1. **None**: No authentication
2. **API Key**: 
   - Header-based (`Authorization: Bearer <key>` or custom header)
   - Query parameter-based (URL parameter)
3. **OAuth 2.0** (3 sub-types):
   - **Dynamic Discovery** (Full DCR): Copilot Studio discovers endpoints via PRM and registers itself via DCR. *Does NOT work with Entra ID (no DCR/CIMD).*
   - **Dynamic** (DCR without discovery): You provide auth/token URLs, Copilot Studio registers via DCR. *Does NOT work with Entra ID (no DCR/CIMD).*
   - **Manual**: You provide Client ID, Client Secret, Authorization URL, Token URL, Refresh URL, Scopes. *This is the mode to use with Entra ID.*

### Manual OAuth with Entra ID

| Field | Value |
|-------|-------|
| Client ID | From your Entra app registration |
| Client Secret | From your Entra app registration |
| Authorization URL | `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize` |
| Token URL | `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token` |
| Refresh URL | Same as Token URL |
| Scopes | `api://{server-app-id}/user_impersonation` |

After creation, Copilot Studio provides a **callback URL** that must be registered as a redirect URI in the Entra app registration.

### Transport

- **Streamable HTTP only** (SSE deprecated after August 2025)

### Onboarding UX

Copilot Studio has a built-in wizard:
1. Tools > Add > Custom > MCP
2. Enter MCP server URL
3. Select auth type
4. Configure credentials
5. Test connection
6. Select which tools to enable

## Agent 365

### What It Is

Agent 365 provides **enterprise-grade MCP servers for Microsoft 365 services**. These are Microsoft-hosted MCP servers that give agents governed access to M365 data.

### Available MCP Servers (Frontier Preview)

| MCP Server | Data Access | Scope Pattern |
|-----------|-------------|---------------|
| **Outlook Mail** | Read/send emails | `McpServers.Mail.All` |
| **Calendar** | Read/manage events | `McpServers.Calendar.All` |
| **Teams** | Read/send messages | `McpServers.Teams.All` |
| **SharePoint/OneDrive** | Read/manage files | `McpServers.Files.All` |
| **User Profile** | Read user info | `McpServers.UserProfile.All` |
| **Word** | Read/create documents | `McpServers.Word.All` |
| **Dataverse** | Query business data | `McpServers.Dataverse.All` |
| **Copilot Search** | Enterprise search | `McpServers.Search.All` |

### App ID

Agent 365 uses a single Entra application: `ea9ffc3e-8a23-4a7d-836d-234d7c7565c1`

### Governance Model

Agent 365 MCP servers are governed through the **M365 Admin Center**:

- **Activation**: IT admins activate/deactivate specific MCP servers
- **Consent**: Each MCP server is a permission on the Agent 365 app. Admin grants permissions when onboarding an agent.
- **Scoped access**: Only the granted permissions are available to the agent
- **Policy enforcement**: Rate limits, payload checks, security scans at runtime
- **Observability**: Full tracing via Microsoft Defender Advanced Hunting

### How It Differs from Graph MCP Server

| Aspect | Graph MCP Server | Agent 365 MCP Servers |
|--------|-----------------|----------------------|
| **Hosting** | Single server, 34 scopes | Multiple servers, service-specific |
| **Audience** | Developers (VS Code) | Enterprise agents (M365) |
| **Auth** | Delegated only | Entra app registration with scoped permissions |
| **Governance** | PowerShell provisioning | M365 Admin Center |
| **Observability** | Graph Activity Logs | Defender Advanced Hunting |
| **Status** | GA | Frontier Preview |

## Cross-Platform Compatibility Matrix

Can the same MCP server be called from all three platforms?

| MCP Server Auth Type | AI Foundry | Copilot Studio | Agent 365 |
|---------------------|------------|----------------|-----------|
| Entra delegated (user-interactive) | Yes (OAuth passthrough) | Yes (Manual OAuth) | N/A (uses own servers) |
| Entra app-only (client_credentials) | Yes (Agent identity) | No (needs user context) | N/A |
| API Key | Yes (custom headers) | Yes (API Key auth) | N/A |
| Unauthenticated | Yes | Yes (None auth) | N/A |

### What Your MCP Server Needs for All Platforms

To support both Foundry and Copilot Studio:

1. **Entra app registration** with both:
   - Delegated scope (`user_impersonation`) for Copilot Studio / interactive flows
   - App role (`MCP.Access`) for Foundry agent identity / unattended flows

2. **EasyAuth `allowedClientApplications`** listing:
   - VS Code: `aebc6443-996d-45c2-90f0-388ff96faa56`
   - Copilot Studio: Your registered client app ID
   - Foundry Agent: The agent identity's app ID

3. **PRM endpoint** serving correct authorization server and scopes

## Key Takeaway

> **Choose your platform based on your agent's autonomy level.** Copilot Studio is for user-facing bots that need interactive consent. Foundry is for autonomous agents that act under their own identity. Agent 365 is for M365-specific scenarios with admin-governed access. If you're building an MCP server, design it to accept tokens from all three by supporting both delegated and app-only flows.
