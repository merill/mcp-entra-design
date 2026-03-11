# 6. Pattern 2: Build Your Own MCP Server with EasyAuth + PRM

## Overview

This is the pattern for building **your own MCP server** hosted on Azure App Service or Azure Functions, secured by Entra ID via **EasyAuth v2** and **Protected Resource Metadata (PRM)**.

This is the most flexible pattern — it supports both delegated (user-interactive) and application (agent-only) flows, works with any data source, and gives you full control over tools and authorization.

## Architecture

```
                                        ┌─────────────┐
                                        │  Entra ID   │
                                        │ (Auth Server)│
                                        └──────┬──────┘
                                               │ tokens
                                               │
┌──────────────┐     HTTPS + Bearer     ┌──────┴──────────────┐
│ MCP Client   │───────────────────────▶│ Azure App Service   │
│ (VS Code /   │                        │ ┌─────────────────┐ │
│  Foundry /   │◀── 401 + PRM pointer ──│ │   EasyAuth v2   │ │
│  Custom)     │                        │ │ (auth middleware)│ │
└──────────────┘                        │ └────────┬────────┘ │
                                        │          │ validated │
                                        │ ┌────────▼────────┐ │
                                        │ │  Your MCP Server │ │
                                        │ │  (FastAPI/Node)  │ │
                                        │ └─────────────────┘ │
                                        └─────────────────────┘
```

## Step-by-Step Setup

### 1. Create the App Registration

```bash
# Create an app registration for the MCP server
az ad app create \
  --display-name "My MCP Server" \
  --sign-in-audience "AzureADMyOrg"

# Record the Application (client) ID
APP_ID=$(az ad app list --display-name "My MCP Server" --query "[0].appId" -o tsv)

# Add an Application ID URI
az ad app update --id $APP_ID \
  --identifier-uris "api://$APP_ID"

# Expose a scope (user_impersonation for delegated flow)
az ad app update --id $APP_ID \
  --set "api.oauth2PermissionScopes=[{
    \"id\": \"$(uuidgen)\",
    \"adminConsentDisplayName\": \"Access MCP tools\",
    \"adminConsentDescription\": \"Allows the app to access MCP tools on behalf of the signed-in user\",
    \"userConsentDisplayName\": \"Access MCP tools\",
    \"userConsentDescription\": \"Allows the app to access MCP tools on your behalf\",
    \"isEnabled\": true,
    \"type\": \"User\",
    \"value\": \"user_impersonation\"
  }]"
```

### 2. Add an App Role (for Agent Identity / client_credentials)

```json
{
  "appRoles": [
    {
      "id": "unique-guid-here",
      "displayName": "MCP Access",
      "value": "MCP.Access",
      "allowedMemberTypes": ["Application"],
      "description": "Allows agents to call MCP tools using client_credentials flow",
      "isEnabled": true
    }
  ]
}
```

This role is essential for Foundry agent identities (`ServiceIdentity` principals) which cannot use `preAuthorizedApplications`.

### 3. Configure EasyAuth v2

In the App Service **Authentication** settings:

- **Identity provider**: Microsoft Entra ID
- **App registration**: Select your MCP server's app registration
- **Client application requirement**: "Allow requests from specific client applications"
- **Allowed client applications**: Add VS Code (`aebc6443-996d-45c2-90f0-388ff96faa56`) and any other client IDs
- **Token store**: Enabled
- **Runtime version**: `~2` (critical — v1 doesn't enforce auth properly)

### 4. Enable PRM

Set the app setting:

```bash
az webapp config appsettings set \
  --name my-mcp-server \
  --resource-group my-rg \
  --settings "WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://$APP_ID/user_impersonation"
```

This causes EasyAuth to:
- Serve `/.well-known/oauth-protected-resource` with the PRM document
- Include `resource_metadata` URL in `WWW-Authenticate` headers on 401 responses

### 5. The PRM Document (auto-generated)

After configuration, `GET /.well-known/oauth-protected-resource` returns:

```json
{
  "resource": "https://my-mcp-server.azurewebsites.net",
  "authorization_servers": [
    "https://login.microsoftonline.com/{tenant-id}/v2.0"
  ],
  "scopes_supported": [
    "api://{app-id}/user_impersonation"
  ]
}
```

This endpoint is **exempt from authentication** by design — MCP clients must be able to fetch it without a token.

## The FastAPI PR Pattern (PR #19)

The reference implementation is from [PR #19](https://github.com/Azure-Samples/msdocs-fastapi-postgresql-sample-app/pull/19) — a FastAPI + MCP server with full Entra auth.

### MCP Server Code (`mcp_server.py`)

```python
from mcp.server.fastmcp import FastMCP

# Create MCP server instance
mcp = FastMCP(
    "Restaurant MCP Server",
    stateless_http=True  # Important: stateless for App Service scaling
)

@mcp.tool()
async def get_restaurants(query: str) -> str:
    """Search for restaurants in the database."""
    # Your tool implementation
    results = await db.search(query)
    return json.dumps(results)

@mcp.tool()
async def add_review(restaurant_id: str, rating: int, comment: str) -> str:
    """Add a review for a restaurant."""
    review = await db.add_review(restaurant_id, rating, comment)
    return json.dumps(review)
```

### Mounting in FastAPI (`app.py`)

```python
from fastapi import FastAPI
from mcp_server import mcp

app = FastAPI()

# Mount MCP at /mcp/mcp
# The double path is because FastMCP mounts at /mcp within the subapp
app.mount("/mcp", mcp.streamable_http_app())
```

### EasyAuth Configuration (`auth.json`)

```json
{
  "auth": {
    "rolesSource": "appToken",
    "identityProviders": {
      "azureActiveDirectory": {
        "registration": {
          "clientId": "<mcp-server-app-id>",
          "openIdIssuer": "https://login.microsoftonline.com/<tenant-id>/v2.0"
        },
        "validation": {
          "allowedClientApplications": [
            "aebc6443-996d-45c2-90f0-388ff96faa56",
            "<foundry-agent-app-id>"
          ],
          "defaultAuthorizationPolicy": {
            "allowedApplications": [],
            "allowedPrincipals": {
              "identities": []
            }
          }
        }
      }
    }
  },
  "platform": {
    "runtimeVersion": "~2"
  },
  "globalValidation": {
    "unauthenticatedClientAction": "Return401"
  }
}
```

**Critical settings**:
- `runtimeVersion: "~2"` — v1 doesn't enforce auth properly
- `unauthenticatedClientAction: "Return401"` — returns 401 instead of redirecting to login (MCP clients need 401)
- `allowedClientApplications` — whitelist of allowed MCP client app IDs

### Gunicorn Configuration

```python
# gunicorn.conf.py
bind = "0.0.0.0:8000"
workers = 2
worker_class = "uvicorn.workers.UvicornWorker"
lifespan = "on"  # CRITICAL: enables FastAPI lifespan events for MCP session manager
```

Without `lifespan: "on"`, the MCP session manager doesn't initialize and sessions break.

## Supporting Both Delegated and Agent Identity Auth

To support both VS Code (delegated) and Foundry agents (client_credentials):

### What the Token Looks Like — Delegated

```json
{
  "aud": "api://my-mcp-server-app-id",
  "iss": "https://login.microsoftonline.com/{tenant}/v2.0",
  "sub": "user-object-id",
  "scp": "user_impersonation",
  "azp": "aebc6443-996d-45c2-90f0-388ff96faa56",
  "name": "Jane Developer"
}
```

- `scp` (scope) claim present — this is a delegated token
- `sub` is the user — the agent acts on their behalf
- `azp` is the MCP client (VS Code)

### What the Token Looks Like — Agent Identity

```json
{
  "aud": "api://my-mcp-server-app-id",
  "iss": "https://login.microsoftonline.com/{tenant}/v2.0",
  "sub": "agent-service-principal-id",
  "roles": ["MCP.Access"],
  "azp": "agent-identity-app-id"
}
```

- `roles` claim present (not `scp`) — this is an app-only token
- `sub` is the agent's service principal — no user in the chain
- The MCP server can check for `MCP.Access` role to authorize

### Tool-Level Authorization

EasyAuth handles authentication (who are you?) but not per-tool authorization (what can you do?). Implement this in code:

```python
from fastapi import Request

@mcp.tool()
async def delete_restaurant(request: Request, restaurant_id: str) -> str:
    """Delete a restaurant (admin only)."""
    # Access claims from EasyAuth
    principal = request.headers.get("X-MS-CLIENT-PRINCIPAL")
    claims = decode_principal(principal)
    
    if "Admin" not in claims.get("roles", []):
        return "Error: Insufficient permissions"
    
    await db.delete(restaurant_id)
    return "Deleted"
```

## Calling Downstream APIs (OBO Pattern)

If your MCP server needs to call Microsoft Graph or other APIs on behalf of the user:

**DO NOT** forward the incoming token. The MCP spec explicitly forbids this:

> *"MCP servers MUST NOT pass through the token it received from the MCP client."*

Instead, use the **On-Behalf-Of (OBO)** flow:

```python
from msal import ConfidentialClientApplication

msal_app = ConfidentialClientApplication(
    client_id=MCP_SERVER_APP_ID,
    client_credential=MCP_SERVER_SECRET,
    authority=f"https://login.microsoftonline.com/{TENANT_ID}"
)

def call_graph_on_behalf_of(incoming_token: str, scopes: list[str]):
    result = msal_app.acquire_token_on_behalf_of(
        user_assertion=incoming_token,
        scopes=scopes  # e.g., ["https://graph.microsoft.com/User.Read"]
    )
    
    if "access_token" in result:
        # Use this new token for Graph API calls
        return result["access_token"]
    else:
        raise Exception(f"OBO failed: {result.get('error_description')}")
```

## Key Takeaway

> **EasyAuth + PRM is the "build your own" pattern.** It gives you full control: any data source, any tool logic, both delegated and agent identity auth. The tradeoff is more configuration than the Graph MCP Server pattern. Master the critical settings: `runtimeVersion: "~2"`, `Return401`, `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES`, and `lifespan: "on"` in gunicorn.
