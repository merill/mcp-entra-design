# 16. Demo Plan, Code Samples & Architecture Diagrams

## Demo Slot Budget

The README allocates **10 minutes** for demos. Given the mixed audience and setup risks, structure as:

| Demo | Duration | Type | Audience |
|------|----------|------|----------|
| **Demo 1**: Connect VS Code to Graph MCP Server | 2 min | Live | Everyone |
| **Demo 2**: Build & deploy your own MCP server (TypeScript/Node.js) | 5 min | Hybrid (pre-recorded fallback) | Developers |
| **Demo 3**: Inspect auth flow in browser DevTools | 3 min | Live | Everyone |

Total: 10 min. Each demo is self-contained — if one fails, skip to the next.

---

## Demo 1: Connect VS Code to Graph MCP Server

### Goal

Show the audience how simple the end-user experience is: two lines of config, sign in, and you're calling Microsoft Graph through an MCP tool.

### Pre-Requisites (done before the talk)

1. Tenant with `Grant-EntraBetaMCPServerPermission -ApplicationName VisualStudioCode` already run
2. VS Code Insiders with MCP support enabled
3. Signed in to Entra ID in VS Code

### Script

1. Open VS Code, show empty `.vscode/mcp.json`
2. Add the Graph MCP Server config:

```json
{
  "servers": {
    "microsoft-graph": {
      "type": "remote",
      "url": "https://mcp.svc.cloud.microsoft/enterprise",
      "transport": "streamable-http"
    }
  }
}
```

3. Open Copilot Chat, type: "List my recent emails"
4. VS Code prompts for sign-in (or uses SSO) — show the consent screen briefly
5. Tool result appears: emails listed

### Talking Points

- "No credentials in the config file. No API keys. No secrets. Just a URL."
- "The auth is fully dynamic — VS Code discovers Entra ID through PRM, signs the user in with PKCE, and sends a scoped token."
- "Behind the scenes, the Graph MCP Server called Microsoft Graph using OBO. Every call is in the Graph Activity Logs."

### Fallback

If live demo fails (network, tenant issues), show a 30-second screen recording captured the day before.

---

## Demo 2: Build & Deploy Your Own MCP Server (TypeScript/Node.js)

### Goal

Walk through a working MCP server that exposes a custom tool, secured by Entra ID via EasyAuth + PRM, running on Azure App Service. This is the core "developer takeaway" demo.

### Architecture

```
┌───────────────┐                          ┌────────────────┐
│   VS Code     │                          │   Entra ID     │
│   (MCP Client)│                          │  (Auth Server)  │
│               │◀── 401 + PRM pointer ────│                │
│   client_id:  │                          └───────┬────────┘
│   aebc6443... │                                  │ tokens
│               │    HTTPS + Bearer token   ┌──────┴─────────┐
│               │─────────────────────────▶│ App Service     │
│               │                          │ ┌─────────────┐ │
│               │                          │ │  EasyAuth   │ │
│               │                          │ │  v2 + PRM   │ │
│               │                          │ └──────┬──────┘ │
│               │                          │ ┌──────▼──────┐ │
│               │◀─────────────────────────│ │ Node.js MCP │ │
│               │    tool results          │ │   Server    │ │
│               │                          │ └─────────────┘ │
└───────────────┘                          └────────────────┘
```

### Code Sample: `server.ts`

The full TypeScript MCP server — a "company directory" tool that returns mock employee data. Small enough to show on one slide, real enough to demonstrate the pattern.

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  StreamableHTTPServerTransport,
  randomUUID,
} from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { Request, Response } from "express";
import { z } from "zod";

// --- Mock data (in real life: your database, API, etc.) ---
const employees = [
  { id: "1", name: "Alice Chen", role: "Engineering Lead", department: "Platform" },
  { id: "2", name: "Bob Martinez", role: "Security Architect", department: "Identity" },
  { id: "3", name: "Carol Okafor", role: "Product Manager", department: "AI Agents" },
  { id: "4", name: "Dave Kim", role: "SRE", department: "Platform" },
];

// --- MCP Server setup ---
const server = new McpServer({
  name: "contoso-directory",
  version: "1.0.0",
});

// Tool 1: Search employees
server.tool(
  "search_employees",
  "Search the company directory by name or department",
  { query: z.string().describe("Search term (name or department)") },
  async ({ query }) => {
    const results = employees.filter(
      (e) =>
        e.name.toLowerCase().includes(query.toLowerCase()) ||
        e.department.toLowerCase().includes(query.toLowerCase())
    );
    return {
      content: [
        {
          type: "text",
          text:
            results.length > 0
              ? JSON.stringify(results, null, 2)
              : `No employees found matching "${query}"`,
        },
      ],
    };
  }
);

// Tool 2: Get employee by ID
server.tool(
  "get_employee",
  "Get details for a specific employee",
  { id: z.string().describe("Employee ID") },
  async ({ id }) => {
    const emp = employees.find((e) => e.id === id);
    if (!emp) {
      return { content: [{ type: "text", text: `Employee ${id} not found` }] };
    }
    return { content: [{ type: "text", text: JSON.stringify(emp, null, 2) }] };
  }
);

// Tool 3: Who-am-I (shows the caller's identity from the Entra token)
server.tool(
  "whoami",
  "Shows who is calling this MCP server (from the Entra ID token)",
  {},
  async (_args, extra) => {
    // EasyAuth injects identity headers that we can read
    // In production, read X-MS-CLIENT-PRINCIPAL or parse the Bearer token
    return {
      content: [
        {
          type: "text",
          text: [
            "Identity info from EasyAuth headers:",
            `  Name: (from X-MS-CLIENT-PRINCIPAL-NAME)`,
            `  IDP:  (from X-MS-CLIENT-PRINCIPAL-IDP)`,
            `  ID:   (from X-MS-CLIENT-PRINCIPAL-ID)`,
            "",
            "In a real deployment, these headers are injected by EasyAuth",
            "after validating the Bearer token from Entra ID.",
          ].join("\n"),
        },
      ],
    };
  }
);

// --- Express app with Streamable HTTP transport ---
const app = express();
app.use(express.json());

// Session management for stateful connections
const transports: Record<string, StreamableHTTPServerTransport> = {};

// MCP endpoint — POST for requests, GET for SSE, DELETE for cleanup
app.post("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  if (sessionId && transports[sessionId]) {
    // Existing session
    await transports[sessionId].handleRequest(req, res);
  } else if (!sessionId) {
    // New session — create transport and connect
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        transports[id] = transport;
      },
    });

    transport.onclose = () => {
      const id = Object.keys(transports).find((k) => transports[k] === transport);
      if (id) delete transports[id];
    };

    await server.connect(transport);
    await transport.handleRequest(req, res);
  } else {
    res.status(400).json({ error: "Invalid session" });
  }
});

app.get("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.headers["mcp-session-id"] as string;
  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res);
  } else {
    res.status(400).json({ error: "Invalid session" });
  }
});

app.delete("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.headers["mcp-session-id"] as string;
  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res);
  } else {
    res.status(400).json({ error: "Invalid session" });
  }
});

// Health check
app.get("/health", (_req, res) => {
  res.json({ status: "ok", tools: ["search_employees", "get_employee", "whoami"] });
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(`MCP server listening on port ${PORT}`);
});
```

### Code Sample: `package.json`

```json
{
  "name": "contoso-directory-mcp",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "build": "tsc",
    "start": "node dist/server.js",
    "dev": "tsx watch server.ts"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.12.0",
    "express": "^4.21.0",
    "zod": "^3.24.0"
  },
  "devDependencies": {
    "@types/express": "^5.0.0",
    "@types/node": "^22.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0"
  }
}
```

### Code Sample: `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": ".",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true
  },
  "include": ["server.ts"]
}
```

### Deployment Script (Azure CLI)

```bash
#!/bin/bash
# deploy.sh — Deploy the MCP server to Azure App Service

RESOURCE_GROUP="mcp-demo-rg"
APP_NAME="contoso-directory-mcp"
LOCATION="eastus2"

# 1. Create resource group
az group create --name $RESOURCE_GROUP --location $LOCATION

# 2. Create App Service Plan (B1 is fine for demo)
az appservice plan create \
  --name "${APP_NAME}-plan" \
  --resource-group $RESOURCE_GROUP \
  --sku B1 \
  --is-linux

# 3. Create Web App (Node.js 22)
az webapp create \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --plan "${APP_NAME}-plan" \
  --runtime "NODE:22-lts"

# 4. Create Entra app registration
APP_ID=$(az ad app create \
  --display-name "Contoso Directory MCP" \
  --sign-in-audience "AzureADMyOrg" \
  --query appId -o tsv)

az ad app update --id $APP_ID \
  --identifier-uris "api://$APP_ID"

# 5. Expose user_impersonation scope
SCOPE_ID=$(python3 -c "import uuid; print(uuid.uuid4())")
az ad app update --id $APP_ID \
  --set "api.oauth2PermissionScopes=[{
    \"id\": \"$SCOPE_ID\",
    \"adminConsentDisplayName\": \"Access MCP tools\",
    \"adminConsentDescription\": \"Access MCP tools on behalf of the user\",
    \"userConsentDisplayName\": \"Access MCP tools\",
    \"userConsentDescription\": \"Access MCP tools on your behalf\",
    \"isEnabled\": true,
    \"type\": \"User\",
    \"value\": \"user_impersonation\"
  }]"

# 6. Add MCP.Access app role (for agent identity / client_credentials)
ROLE_ID=$(python3 -c "import uuid; print(uuid.uuid4())")
az ad app update --id $APP_ID \
  --app-roles "[{
    \"id\": \"$ROLE_ID\",
    \"displayName\": \"MCP Access\",
    \"value\": \"MCP.Access\",
    \"allowedMemberTypes\": [\"Application\"],
    \"description\": \"Allows agents to call MCP tools\",
    \"isEnabled\": true
  }]"

# 7. Enable EasyAuth v2
az webapp auth microsoft update \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --client-id $APP_ID \
  --issuer "https://login.microsoftonline.com/$(az account show --query tenantId -o tsv)/v2.0" \
  --allowed-audiences "api://$APP_ID"

az webapp auth update \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --enabled true \
  --runtime-version "~2" \
  --unauthenticated-client-action Return401

# 8. Enable PRM
az webapp config appsettings set \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --settings "WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://$APP_ID/user_impersonation"

# 9. Allow VS Code as a client
# (This requires updating the auth config's allowedClientApplications — 
#  see docs/06-pattern-easyauth-prm.md for the auth.json format)

# 10. Deploy code
az webapp deploy \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --src-path ./dist \
  --type zip

echo ""
echo "Deployed! MCP server URL: https://${APP_NAME}.azurewebsites.net/mcp"
echo "App ID: $APP_ID"
echo ""
echo "Add to VS Code .vscode/mcp.json:"
echo "{\"servers\":{\"contoso-directory\":{\"type\":\"remote\",\"url\":\"https://${APP_NAME}.azurewebsites.net/mcp\",\"transport\":\"streamable-http\"}}}"
```

### Demo Script

1. **Show the code** (30 sec): Walk through `server.ts` — highlight the three tools, the Express transport setup, and that there's **zero auth code** in the app itself
2. **Show the deployment** (30 sec): "I've already deployed this to App Service with EasyAuth + PRM. Let me show the config." — switch to Azure Portal, show EasyAuth blade, show the PRM app setting
3. **Show VS Code connecting** (2 min): Add the server to `mcp.json`, open Copilot Chat, ask "Who am I?" — show the `whoami` tool returning the signed-in user's identity from EasyAuth headers
4. **Show the PRM document** (30 sec): Open browser, navigate to `https://<app>.azurewebsites.net/.well-known/oauth-protected-resource` — show the JSON
5. **Search employees** (1 min): "Search for people in the Platform department" — show tool invocation and results
6. **Key point** (30 sec): "The MCP server has zero auth code. EasyAuth handles everything. The only auth-related thing in our code could be reading the `X-MS-CLIENT-PRINCIPAL` header for per-tool authorization."

### Pre-Recorded Fallback

Record the full demo flow (3 min) the day before. If any step fails live:
- Network issue: play the recording
- EasyAuth misconfigured: show the deployment script and explain what it does
- VS Code auth prompt fails: show the manual token test via curl

---

## Demo 3: Inspect the Auth Flow in Browser DevTools

### Goal

Show the audience the actual HTTP traffic from Section 15 (auth flow walkthrough) happening in real time. This demystifies the PRM/OIDC discovery and makes the "401 -> PRM -> OIDC -> sign-in -> token" dance tangible.

### Script

1. Open browser DevTools (Network tab), clear all
2. Use `curl` or a simple fetch to hit the MCP server without a token — show the **401 response** with `WWW-Authenticate: Bearer resource_metadata="..."` header
3. Click the PRM URL — show the **PRM JSON document** (authorization server, scopes)
4. Navigate to the OIDC discovery URL — show `/.well-known/openid-configuration` response with the authorize/token endpoints
5. Point out: "This is exactly what VS Code does under the hood. Three discovery requests, then the OAuth dance."

### Commands to Show

```bash
# 1. Hit the MCP endpoint without auth — get 401
curl -v -X POST https://contoso-directory-mcp.azurewebsites.net/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"initialize","id":1,"params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"demo","version":"0.1"}}}'

# Response includes:
# HTTP/1.1 401 Unauthorized
# WWW-Authenticate: Bearer resource_metadata="https://contoso-directory-mcp.azurewebsites.net/.well-known/oauth-protected-resource"

# 2. Fetch the PRM document
curl -s https://contoso-directory-mcp.azurewebsites.net/.well-known/oauth-protected-resource | jq .

# 3. Fetch OIDC discovery (the working path — after the ASM 404)
curl -s https://login.microsoftonline.com/<tenant-id>/v2.0/.well-known/openid-configuration | jq .

# 4. Show the ASM path that fails (for educational value)
curl -s -o /dev/null -w "%{http_code}" \
  https://login.microsoftonline.com/<tenant-id>/v2.0/.well-known/oauth-authorization-server
# Output: 404
```

### Talking Points

- "Step 4 is the ASM request that returns 404 — this is expected because Entra doesn't host RFC 8414 metadata at that path."
- "Step 6 in the walkthrough (OIDC discovery after path) is what succeeds. The spec defines this fallback chain."
- "Every MCP client that supports the spec does this same dance. VS Code, Copilot Studio (Manual mode), custom clients — they all follow PRM -> ASM (fail) -> OIDC (succeed)."

---

## Architecture Diagrams for Slides

### Diagram 1: MCP Protocol Overview (Slide 2-3)

```
                    ┌──────────────────────────────────────┐
                    │           MCP Ecosystem               │
                    │                                       │
  ┌──────────┐     │  ┌─────────┐        ┌─────────────┐  │
  │  Human   │────▶│  │   MCP   │──JSON──▶│  MCP Server │  │
  │  User    │     │  │  Client  │  RPC   │  (Tools,    │  │
  └──────────┘     │  │(VS Code, │◀──────│   Resources, │  │
                   │  │ Foundry, │        │   Prompts)  │  │
                   │  │ Copilot  │        └──────┬──────┘  │
                   │  │ Studio)  │               │         │
                   │  └─────────┘        ┌───────▼───────┐ │
                   │                     │  Downstream   │ │
                   │                     │  APIs / Data  │ │
                   │                     └───────────────┘ │
                   └──────────────────────────────────────┘

  Transport:
    stdio  ─── Local (no auth needed)
    HTTP   ─── Remote (auth required) ◀── THIS TALK
```

### Diagram 2: The Three Enterprise Patterns (Slide 10-11)

```
Pattern 1: Graph MCP Server        Pattern 2: EasyAuth + PRM       Pattern 3: APIM Gateway
(Microsoft-managed)                (Build your own)                 (Zero-code)

┌────────┐    ┌──────────────┐    ┌────────┐    ┌────────────┐    ┌────────┐    ┌──────┐    ┌─────────┐
│VS Code │───▶│ Graph MCP    │    │VS Code │───▶│ App Service│    │VS Code │───▶│ APIM │───▶│REST API │
│        │    │ Server       │    │        │    │ + EasyAuth │    │        │    │      │    │(existing)│
│        │    │ (delegated   │    │        │    │ + PRM      │    │        │    │ JWT  │    └─────────┘
│        │    │  only)       │    │        │    │            │    │        │    │ +Rate│
│        │    └──────┬───────┘    │        │    │ Your code  │    │        │    │ +Log │
└────────┘           │            └────────┘    └────────────┘    └────────┘    └──────┘
                     ▼
              Microsoft Graph
```

### Diagram 3: Entra Agent ID Two-Tier Model (Slide 8)

```
                 ┌────────────────────────────────┐
                 │    Agent Identity Blueprint     │
                 │    ─────────────────────────    │
                 │    Holds OAuth credentials      │
                 │    Template for a "kind" of     │
                 │    agent. Kill switch for all.   │
                 └────────┬──────────┬────────────┘
                          │          │
                   ┌──────▼───┐ ┌────▼──────┐
                   │ Agent    │ │ Agent     │
                   │ Identity │ │ Identity  │
                   │ "Sales"  │ │ "Support" │
                   │          │ │           │
                   │ Type:    │ │ Type:     │
                   │ Service  │ │ Service   │
                   │ Identity │ │ Identity  │
                   │          │ │           │
                   │ Sponsors:│ │ Sponsors: │
                   │ @alice   │ │ @bob      │
                   └──────────┘ └───────────┘

  vs. traditional:  1 App Registration = 1 identity (shared by all instances)
  Agent ID:         1 Blueprint = N identities (each independently governed)
```

### Diagram 4: Auth Flow Sequence (Slide 12-13)

```
VS Code                    MCP Server              Entra ID
  │                         (EasyAuth)                 │
  │── POST /mcp ──────────▶│                          │
  │                         │                          │
  │◀── 401 + PRM URL ──────│                          │
  │                         │                          │
  │── GET /.well-known/ ──▶│                          │
  │   oauth-protected-      │                          │
  │   resource              │                          │
  │◀── PRM JSON ────────────│                          │
  │                         │                          │
  │── GET /.well-known/oauth-authorization-server ───▶│
  │◀── 404 ───────────────────────────────────────────│
  │                         │                          │
  │── GET /.well-known/openid-configuration ─────────▶│
  │◀── OIDC metadata ─────────────────────────────────│
  │                         │                          │
  │══ Browser: authorize + PKCE ═════════════════════▶│
  │◀═ code callback ══════════════════════════════════│
  │                         │                          │
  │── POST /token (code + verifier) ─────────────────▶│
  │◀── access_token + refresh_token ──────────────────│
  │                         │                          │
  │── POST /mcp ──────────▶│                          │
  │   Authorization: Bearer │                          │
  │                         │── validate token ──────▶ │
  │                         │◀── valid ───────────────│
  │◀── MCP capabilities ───│                          │
```

### Diagram 5: Consent Decision Tree (Slide for Q&A/reference)

```
Is the MCP client pre-authorized?
│
├── Yes (preAuthorizedApplications or app role assigned)
│   └── No consent prompt. Silent token acquisition.
│       Example: VS Code → Graph MCP Server (admin-provisioned)
│
└── No
    │
    ├── Is user consent allowed in tenant?
    │   │
    │   ├── Yes → User sees consent prompt
    │   │   └── User approves → token issued
    │   │
    │   └── No → "Needs admin approval" error
    │       └── Admin grants consent in portal / PowerShell
    │
    └── Is this client_credentials (app-only)?
        └── App role must be explicitly assigned by admin
            └── No consent prompt (admin pre-approves via role assignment)
```

### Diagram 6: Multi-Hop OBO Token Flow (Slide for EasyAuth pattern)

```
┌────────┐  delegated   ┌────────────┐   OBO token    ┌─────────────┐
│VS Code │  token (T1)  │ MCP Server │   (T2)         │ Downstream  │
│(user   │─────────────▶│ (EasyAuth  │───────────────▶│ API         │
│ signed │  aud: MCP    │  validates │  aud: Graph    │ (e.g. Graph)│
│ in)    │  scp: user_  │  T1)       │  scp: User.Read│             │
└────────┘  impersonation└────────────┘                └─────────────┘

NEVER forward T1 to downstream APIs.
Always exchange T1 for T2 via OBO (client_credentials + user_assertion).
```

---

## Code Samples Summary

### What to Provide as Handouts / GitHub Repo

| File | Purpose | Language |
|------|---------|----------|
| `server.ts` | Complete MCP server with 3 tools | TypeScript |
| `package.json` | Dependencies | — |
| `tsconfig.json` | TypeScript config | — |
| `deploy.sh` | Full Azure deployment + Entra setup | Bash |
| `.vscode/mcp.json` | VS Code client config | JSON |

### What's NOT in the Code Samples (Deliberate)

- **No auth middleware code**: EasyAuth handles it. The whole point is that you don't write auth code.
- **No token validation code**: Stays in the platform. Only shown for Container Apps scenario (where EasyAuth isn't available).
- **No MSAL code in the MCP server itself**: Only needed if doing OBO to call downstream APIs (covered in docs/06).

---

## Demo Environment Checklist

### The Night Before

- [ ] Verify tenant access — sign in to Azure Portal
- [ ] Verify `Grant-EntraBetaMCPServerPermission` was run
- [ ] Verify App Service is running, EasyAuth green, PRM endpoint returns valid JSON
- [ ] Verify VS Code Insiders has MCP support enabled
- [ ] Run through Demo 1 end-to-end
- [ ] Run through Demo 2 end-to-end
- [ ] Record fallback videos for Demo 1 and Demo 2
- [ ] Prepare curl commands in a terminal tab (Demo 3)
- [ ] Test network at the venue (or have mobile hotspot ready)
- [ ] Clear browser cache and VS Code MCP server list (clean slate)

### During the Talk

- [ ] Have fallback recordings ready in a browser tab
- [ ] Keep Azure Portal open to the EasyAuth blade
- [ ] Keep a terminal with curl commands pre-typed
- [ ] Have the PRM URL bookmarked

---

## Slide Outline (60 Minutes)

For reference — maps knowledge base sections to slides:

| Slide # | Time | Topic | Source Doc | Demo? |
|---------|------|-------|-----------|-------|
| 1 | 0:00 | Title + session goals | 00 | — |
| 2-3 | 0:02 | What is MCP? (Diagram 1) | 00 | — |
| 4-5 | 0:05 | stdio vs remote — why auth matters | 01 | — |
| 6-8 | 0:10 | MCP auth spec: PRM, ASM, CIMD, DCR, Resource Indicators | 02 | — |
| 9-10 | 0:15 | Client registration: CIMD, DCR, and Entra | 03 | — |
| 11-12 | 0:20 | Entra Agent ID (Diagram 3) | 04 | — |
| 13-14 | 0:25 | Pattern 1: Graph MCP Server (Diagram 2) | 05 | **Demo 1** |
| 15-17 | 0:30 | Pattern 2: EasyAuth + PRM (Diagram 6) | 06 | **Demo 2** |
| 18 | 0:38 | Pattern 3: APIM Gateway (Diagram 2) | 07 | — |
| 19 | 0:40 | Auth flow walkthrough (Diagram 4) | 15 | **Demo 3** |
| 20-21 | 0:45 | Agent platforms: Foundry, Copilot Studio, Agent 365 | 09 | — |
| 22 | 0:48 | Consent patterns (Diagram 5) | 10 | — |
| 23 | 0:50 | Auditability + scalability highlights | 11, 12 | — |
| 24-25 | 0:53 | Top 10 pitfalls (from the 36) | 14 | — |
| 26 | 0:56 | Key takeaways + resources | README | — |
| 27 | 0:58 | Q&A | — | — |

### Pitfalls to Highlight on Slides (Top 10 from the 36)

Select the most impactful across severity and category:

1. **#C1** — Missing `runtimeVersion: "~2"` in EasyAuth (Critical: security bypass)
2. **#D3** — Missing `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES` (High: PRM not served)
3. **#A4** — `RedirectToLoginPage` instead of `Return401` (High: breaks MCP clients)
4. **#B2** — `ServiceIdentity` can't be added to `preAuthorizedApplications` (High: silent failure)
5. **#F1** — Forwarding tokens to downstream APIs (Critical: spec violation)
6. **#F2** — Missing audience validation (Critical: security)
7. **#F3** — Missing resource parameter (Critical: audience mismatch)
8. **#E2** — Missing `lifespan: "on"` in gunicorn (Medium: sessions break)
9. **#H1** — Graph MCP Server not provisioned in tenant (Medium: 401 forever)
10. **#J1** — Stateful server behind load balancer without affinity (Medium: lost sessions)

---

## Post-Talk Resources

Provide attendees with:

1. **This knowledge base** — link to the GitHub repo (all 17 docs)
2. **Code samples** — the `server.ts` + `deploy.sh` from Demo 2
3. **Key URLs**:
   - MCP Spec: `https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization`
   - Graph MCP Server: `https://learn.microsoft.com/graph/mcp-server/overview`
   - EasyAuth + MCP: `https://learn.microsoft.com/azure/app-service/configure-authentication-mcp`
   - Functions MCP tutorial: `https://learn.microsoft.com/azure/azure-functions/functions-mcp-tutorial`
   - APIM MCP: `https://learn.microsoft.com/azure/api-management/mcp-server-overview`
   - Entra Agent ID: `https://learn.microsoft.com/graph/api/resources/agentidentity?view=graph-rest-beta`
   - PR #19: `https://github.com/Azure-Samples/msdocs-fastapi-postgresql-sample-app/pull/19`
