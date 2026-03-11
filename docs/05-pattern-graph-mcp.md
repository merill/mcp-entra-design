# 5. Pattern 1: Microsoft Graph MCP Server

## Overview

The **Microsoft MCP Server for Enterprise** is Microsoft's first-party MCP server that provides agent access to Microsoft Graph APIs — the gateway to Microsoft 365 data (mail, calendar, files, teams, users, etc.).

| Property | Value |
|----------|-------|
| **URL** | `https://mcp.svc.cloud.microsoft/enterprise` |
| **Server appId** | `e8c77dc2-69b3-43f4-bc51-3213c9d915b4` |
| **Transport** | Streamable HTTP |
| **Auth model** | Delegated permissions only (no app-only) |
| **Scopes** | 34 MCP-prefixed scopes (e.g., `MCP.User.Read.All`) |

## What Makes This Pattern Unique

The Graph MCP Server has a distinctive architecture that's worth studying:

### 1. It Doesn't Carry Its Own Client ID for Auth

Unlike a typical OAuth resource server that might also authenticate outbound calls with its own credentials, the Graph MCP Server acts purely as a **delegated proxy**. The identity chain is:

```
User (signed in)
  └── MCP Client (VS Code, client_id: aebc6443...)
        └── Graph MCP Server (validates token, calls Graph on behalf of user)
              └── Microsoft Graph API (receives OBO token)
```

The MCP server validates the incoming token but the **user's identity is what matters for authorization**. The MCP server calls Graph APIs using an on-behalf-of token derived from the user's delegated access.

### 2. Delegated-Only — No App-Only Support

*"The MCP Server supports only delegated permissions for user-interactive scenarios. App-only permissions or app-only workflows aren't supported."*

This means:
- Autonomous agents (Foundry, scheduled jobs) cannot use the Graph MCP Server
- A human must be in the loop to provide the delegated consent
- This is a deliberate security choice: Graph data is user-scoped, and Microsoft doesn't want agents accessing it without a user present

### 3. MCP-Prefixed Scope Names

Graph permissions are remapped with an `MCP.` prefix:

| Graph Permission | MCP Scope |
|-----------------|-----------|
| `User.Read.All` | `MCP.User.Read.All` |
| `Mail.Read` | `MCP.Mail.Read` |
| `Files.ReadWrite.All` | `MCP.Files.ReadWrite.All` |
| `Calendars.ReadWrite` | `MCP.Calendars.ReadWrite` |

There are **34 MCP scopes** total. The prefix creates a separate permission boundary — granting `User.Read.All` to an app doesn't automatically grant `MCP.User.Read.All`. This gives admins separate control over Graph API access and MCP access.

## Provisioning

Provisioning is admin-driven, one-time-per-tenant:

### For VS Code (Pre-Registered Client)

```powershell
# Install the module
Install-Module Microsoft.Graph.Entra.Beta -AllowPrerelease

# Connect with admin credentials
Connect-Entra -Scopes "Application.ReadWrite.All"

# Provision VS Code access to the MCP server
Grant-EntraBetaMCPServerPermission -ApplicationName VisualStudioCode
```

This command:
1. Creates a service principal for the Graph MCP Server in your tenant (if not already present)
2. Adds VS Code's appId as a preauthorized client application
3. Grants the specified (or default) MCP scopes

### For Custom MCP Clients

```powershell
# Grant access to a custom client by its app registration ID
Grant-EntraBetaMCPServerPermission -ApplicationId "<your-client-app-id>" -Scopes "MCP.User.Read.All", "MCP.Mail.Read"

# Revoke specific scopes
Revoke-EntraBetaMCPServerPermission -ApplicationId "<your-client-app-id>" -Scopes "MCP.Mail.Read"
```

### Custom Client Registration Steps

1. Register an app in Entra admin center
2. Set supported account type to **Single tenant**
3. Add a redirect URI appropriate for your MCP client type (e.g., `http://localhost:3000/callback` for a local app)
4. Record the Application (client) ID and Directory (tenant) ID
5. In the app's **API permissions**, add delegated permissions for the Microsoft MCP Server — select the `MCP.*` scopes you need
6. Grant admin consent for the delegated permissions
7. Run `Grant-EntraBetaMCPServerPermission` with the app ID

## VS Code Configuration

After provisioning, the VS Code configuration is minimal:

```json
{
  "mcp": {
    "servers": {
      "microsoft-graph": {
        "type": "remote",
        "url": "https://mcp.svc.cloud.microsoft/enterprise",
        "transport": "streamable-http"
      }
    }
  }
}
```

No credentials in the config. VS Code handles the OAuth flow:
1. Sends init request to the MCP server
2. Receives 401 with PRM pointer
3. Discovers Entra ID as the auth server
4. Performs interactive sign-in using VS Code's built-in Entra auth (client ID `aebc6443-996d-45c2-90f0-388ff96faa56`)
5. Obtains token scoped to the MCP server
6. Retries init with Bearer token

## Audit Trail

Every tool invocation through the Graph MCP Server generates a Microsoft Graph API call, which appears in **Microsoft Graph Activity Logs**.

### Filtering for MCP Activity

```kusto
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| project RequestId, TimeGenerated, UserId, RequestMethod, RequestUri, ResponseStatusCode
| order by TimeGenerated desc
```

### What Shows Up

Each MCP tool call translates to one or more Graph API requests:

| MCP Tool | Graph API Call | Log Entry |
|----------|---------------|-----------|
| "Search my emails" | `GET /me/messages?$search=...` | RequestUri contains `/me/messages` |
| "Create a calendar event" | `POST /me/events` | RequestMethod = `POST` |
| "List my files" | `GET /me/drive/root/children` | RequestUri contains `/drive` |

The `UserId` field identifies who the agent was acting on behalf of, providing full accountability.

## Design Lessons from This Pattern

### What to Emulate

1. **Delegated-only for user data**: If your MCP server accesses user-scoped data, consider requiring delegated (user-interactive) permissions. This ensures a human is in the consent chain.

2. **Separate scope namespace**: The `MCP.` prefix pattern creates a separate permission boundary. Your MCP server's scopes should be distinct from your API's direct-access scopes.

3. **Admin-provisioned trust**: Using PowerShell (or admin center) for provisioning keeps IT in control. This is more work than DCR but gives full visibility.

4. **No credentials in client config**: The MCP server URL is the only thing the client needs. Auth is fully dynamic via PRM + OIDC discovery.

### What to Consider Differently

1. **App-only access**: If your MCP server needs to work with autonomous agents (Foundry, Copilot Studio in unattended mode), you need to support `client_credentials` in addition to delegated flows. The Graph MCP Server's delegated-only model won't work for all scenarios.

2. **Multi-client support**: The Graph MCP Server is designed primarily for VS Code. If you need to support Foundry agents, Copilot Studio, and custom clients simultaneously, you'll need a more flexible `allowedClientApplications` configuration.

3. **Custom scopes**: The `MCP.*` prefix pattern requires maintaining a scope mapping. For simpler scenarios, a single `user_impersonation` scope may suffice.

## Comparison: Graph MCP Server vs Building Your Own

| Aspect | Graph MCP Server | Build Your Own |
|--------|-----------------|----------------|
| **Hosting** | Microsoft-managed | You manage (App Service, Functions, etc.) |
| **Auth model** | Delegated only | Delegated + app-only |
| **Consent** | Admin provisions via PowerShell | You configure EasyAuth + app reg |
| **Data access** | Microsoft Graph only | Any data source |
| **Audit** | Graph Activity Logs | Your own logging + EasyAuth logs |
| **Customization** | 34 fixed scopes, fixed tools | Full control over tools and scopes |
| **Agent support** | VS Code + custom clients | Any MCP client |
| **Autonomous agents** | Not supported | Supported via client_credentials |

## Key Takeaway

> **The Graph MCP Server is the exemplar for "managed MCP with enterprise auth."** It demonstrates the end-state: admin-provisioned, delegated-only, fully auditable, zero credentials in client config. Study this pattern even if you're building your own — it shows where the platform is heading. But recognize its limitation: delegated-only means no autonomous agents, which is why you'll likely need Pattern 2 (EasyAuth + PRM) for your own MCP servers.
