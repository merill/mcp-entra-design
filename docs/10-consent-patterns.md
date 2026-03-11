# 10. Consent Patterns for MCP

## The Consent Problem in MCP

When an MCP client connects to an MCP server, someone must approve the permissions the client is requesting. In Entra, this is "consent." MCP introduces new consent challenges because the "client" might be an AI agent, the "user" might not be present, and the permission chain can be multi-hop.

## Consent Taxonomy

| Flow | Who Consents | When | MCP Scenario |
|------|-------------|------|-------------|
| **User consent** | The signed-in user | At auth prompt | VS Code user connecting to an MCP server |
| **Admin consent** | A tenant admin | Pre-provisioned | Enterprise-wide MCP server access |
| **Pre-authorization** | Resource app owner | At app registration time | MCP server pre-authorizes known clients |
| **No consent needed** | N/A | client_credentials flow | Foundry agent using app roles |

## Delegated (User-Interactive) Consent

### How It Works in MCP

1. MCP client sends request to MCP server
2. Server returns 401 (no token)
3. Client discovers auth server via PRM
4. Client initiates OAuth flow with user sign-in
5. **Consent prompt appears** (if not already consented)
6. User approves scopes (e.g., `user_impersonation`)
7. Token issued, client retries

### The Problem: Some MCP Clients Don't Show Consent

From the App Service docs: *"If you are building an MCP tool to be used by GitHub Copilot in Visual Studio Code, the client attempts to use the context of the logged-in user and doesn't display a consent prompt."*

This means:
- If the app isn't pre-authorized, VS Code/GitHub Copilot can't show the consent dialog
- The user gets stuck in an auth loop or sees cryptic errors
- **Solution**: Pre-authorize the client app OR use admin consent

### Pre-Authorization Pattern

Add the MCP client to the server's "Expose an API > Authorized client applications":

```json
// App manifest
{
  "api": {
    "preAuthorizedApplications": [
      {
        "appId": "aebc6443-996d-45c2-90f0-388ff96faa56",
        "delegatedPermissionIds": ["scope-id-for-user-impersonation"]
      }
    ]
  }
}
```

Pre-authorization means the user is **never prompted** for consent — the trust is established at the app registration level.

### Admin Consent

For enterprise-wide deployment, an admin can consent on behalf of all users:

```powershell
# Grant admin consent via Entra admin center
# Enterprise Applications > Your MCP Server > Permissions > Grant admin consent

# Or via CLI
az ad app permission admin-consent --id <mcp-server-app-id>
```

After admin consent, no individual user consent is needed.

### Self-Consent Workaround (Dev/Test)

For development, you can self-consent by navigating to the EasyAuth login endpoint in a browser:

```
https://my-mcp-server.azurewebsites.net/.auth/login/aad
```

This triggers an interactive consent prompt where you can approve the permissions. After this, the MCP client can authenticate without showing its own consent UI.

## App-Only (Client Credentials) — No User Consent

When Foundry agents or other service-to-service callers use `client_credentials` flow:

- **No user is present** — no one to consent
- Authorization is via **app role assignments**, not user consent
- An admin assigns the role (e.g., `MCP.Access`) to the agent's service principal
- This is an admin decision, not a user decision

### App Role Assignment

```bash
# Assign MCP.Access role to the Foundry agent
az rest --method POST \
  --uri "https://graph.microsoft.com/v1.0/servicePrincipals/<mcp-server-sp-id>/appRoleAssignedTo" \
  --body '{
    "principalId": "<agent-sp-object-id>",
    "resourceId": "<mcp-server-sp-id>",
    "appRoleId": "<MCP.Access-role-id>"
  }'
```

### ServiceIdentity Limitation

`ServiceIdentity` principals (Entra Agent ID) **cannot** be added to `preAuthorizedApplications`. This is a known limitation. Use app role assignments + `allowedClientApplications` instead.

## Graph MCP Server Consent Model

The Graph MCP Server uses a unique consent model:

### Provisioning = Consent

```powershell
Grant-EntraBetaMCPServerPermission -ApplicationName VisualStudioCode
```

This single command performs multiple consent-related actions:
1. Creates the MCP Server's service principal in the tenant (if not present)
2. Pre-authorizes VS Code as a client application
3. Grants the default MCP scopes as delegated permissions

### Scope-Level Consent

Scopes are granted per-client:

```powershell
# Grant specific scopes
Grant-EntraBetaMCPServerPermission -ApplicationId "<client-id>" -Scopes "MCP.Mail.Read", "MCP.User.Read.All"

# Revoke specific scopes
Revoke-EntraBetaMCPServerPermission -ApplicationId "<client-id>" -Scopes "MCP.Mail.Read"
```

This gives admins fine-grained control:
- Marketing team's agent gets `MCP.Mail.Read` only
- IT admin's agent gets `MCP.User.Read.All`
- No client gets `MCP.Files.ReadWrite.All` unless explicitly granted

### No User Consent for Graph MCP Server

Because all MCP scopes are admin-consented during provisioning, individual users never see a consent prompt. This is by design — the admin decides what data agents can access.

## Consent in Multi-Hop Scenarios

### Agent -> MCP Server -> Downstream API

When your MCP server calls a downstream API (e.g., Graph) on behalf of the user:

1. **First hop**: User consents to the MCP client accessing the MCP server (scope: `user_impersonation`)
2. **Second hop**: The MCP server uses OBO to get a token for Graph (scope: `User.Read`)
3. **Consent for second hop**: The user must have also consented to the downstream API's permissions

To handle multi-tier consent in a single prompt, use `knownClientApplications`:

```json
// MCP Server's app manifest
{
  "knownClientApplications": [
    "aebc6443-996d-45c2-90f0-388ff96faa56"
  ]
}
```

This causes the consent prompt to include permissions for both the MCP server AND any downstream APIs it needs, in one screen.

## Consent Decision Matrix

| Scenario | Recommended Approach | Why |
|----------|---------------------|-----|
| VS Code + your MCP server | Pre-authorization + admin consent | VS Code can't show consent prompts for MCP |
| Custom desktop client + MCP server | User consent (first use) or admin consent | Desktop apps can show consent UI |
| Foundry agent + MCP server | App role assignment (admin) | No user present in client_credentials flow |
| Copilot Studio + MCP server | Admin consent or Manual OAuth config | Bot scenario, admin provisions |
| Multi-tenant MCP server | Per-tenant admin consent | Each tenant admin must approve independently |
| MCP server calling Graph (OBO) | knownClientApplications + admin consent | Combine multi-hop consent into single prompt |

## Key Takeaway

> **Consent in MCP splits into two worlds: delegated (human-in-the-loop) and app-only (admin-provisioned).** For delegated flows, pre-authorization is almost always required because MCP clients may not display consent prompts. For app-only flows, it's entirely an admin-side operation via app role assignments. Design your MCP server to support both, and use `knownClientApplications` if you need multi-hop OBO.
