# 8. Azure Hosting Platform Comparison

## Recommended Architecture

**Azure API Management** is the recommended default for enterprise MCP on Azure. It provides centralized auth policy, throttling, observability, and governance — and fronts any backend runtime.

For simpler or internal-only scenarios, **App Service + EasyAuth** is the fastest direct-code option with zero auth code.

For low-code connector-driven workflows, **Logic Apps + API Center** is the best option.

## Platform Matrix

| Platform | Role | MCP Support | Auth Model | Best For |
|----------|------|-------------|------------|----------|
| **Azure API Management** | **Enterprise front door** (Recommended) | REST-to-MCP + MCP proxy | JWT validation, subscription keys, credential manager | Centralized governance, auth, throttling, observability |
| **Logic Apps + API Center** | **Low-code** | Connector-action-backed tools | Entra via API Center | SaaS/M365 integration, business automation |
| **Azure App Service** | Simple direct host / backend runtime | Any framework (FastMCP, etc.) | EasyAuth v2 + PRM | Full-framework MCP servers, quick setup |
| **Azure Functions** | Backend runtime / direct host | Native bindings (`McpToolTrigger`) | EasyAuth v2 + PRM | Event-driven, serverless MCP tools |
| **Azure Container Apps** | Backend runtime | Run any MCP server image | Bring-your-own auth | Containerized MCP servers, microservices |

## Azure Functions

### Native MCP Bindings

Azure Functions has first-class MCP support via the MCP extension:

```csharp
// C# - McpToolTrigger
[Function("GetWeather")]
public string GetWeather(
    [McpToolTrigger("get_weather", Description = "Get current weather")]
    ToolInvocationContext context)
{
    var city = context.Arguments["city"].ToString();
    return $"Weather in {city}: Sunny, 72F";
}
```

```typescript
// TypeScript - McpToolTrigger
app.generic('GetWeather', {
  trigger: app.trigger.mcpTool({
    toolName: 'get_weather',
    description: 'Get current weather',
    inputSchema: { type: 'object', properties: { city: { type: 'string' } } }
  }),
  handler: async (context) => {
    return { content: [{ type: 'text', text: `Weather in ${context.city}: Sunny` }] };
  }
});
```

### MCP Extension Server vs Self-Hosted

| Feature | Extension Server | Self-Hosted (Custom Handler) |
|---------|-----------------|------------------------------|
| **Endpoint** | `/runtime/webhooks/mcp` | `/mcp` |
| **Tool definition** | `McpToolTrigger` attribute | Your MCP framework (FastMCP, etc.) |
| **Transport** | Streamable HTTP (managed) | Streamable HTTP (you implement) |
| **Feature flag** | None needed | `AzureWebJobsFeatureFlags=EnableMcpCustomHandlerPreview` |
| **Complexity** | Low | Medium |

### Auth Setup for Functions

```bash
# Enable EasyAuth v2
az webapp auth update \
  --name my-func-app \
  --resource-group my-rg \
  --enabled true \
  --runtime-version "~2" \
  --unauthenticated-client-action Return401

# Enable PRM
az functionapp config appsettings set \
  --name my-func-app \
  --resource-group my-rg \
  --settings "WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://$APP_ID/user_impersonation"
```

### Gotchas

- `webhookAuthorizationLevel: Anonymous` may not work correctly (known issue #138)
- Self-hosted servers need `AzureWebJobsFeatureFlags=EnableMcpCustomHandlerPreview`
- Python self-hosted: set `PYTHONPATH=/home/site/wwwroot/.python_packages/lib/site-packages`
- Local dev requires Azurite (`AzureWebJobsStorage=UseDevelopmentStorage=true`)

## Azure App Service

### Advantages

- Full framework control: FastAPI, Express.js, ASP.NET, Flask
- Persistent processes (websockets, long-running sessions)
- EasyAuth v2 + PRM (same as Functions)
- Built-in deployment slots for zero-downtime updates
- Session affinity (ARR Affinity) for stateful MCP servers

### FastMCP on App Service (Python)

```python
# app.py
from fastapi import FastAPI
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("My MCP Server", stateless_http=True)

@mcp.tool()
async def search_database(query: str) -> str:
    """Search the company database."""
    results = await db.search(query)
    return json.dumps(results)

app = FastAPI()
app.mount("/mcp", mcp.streamable_http_app())
```

### TypeScript/Node.js on App Service

```typescript
// server.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';

const app = express();
const mcpServer = new McpServer({ name: 'my-server', version: '1.0.0' });

mcpServer.tool('search_database', { query: z.string() }, async ({ query }) => {
  const results = await db.search(query);
  return { content: [{ type: 'text', text: JSON.stringify(results) }] };
});

app.post('/mcp', async (req, res) => {
  const transport = new StreamableHTTPServerTransport('/mcp');
  await mcpServer.connect(transport);
  await transport.handleRequest(req, res);
});

app.listen(8080);
```

### Auth Setup (Same as Functions)

```bash
az webapp config appsettings set \
  --name my-app \
  --resource-group my-rg \
  --settings "WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://$APP_ID/user_impersonation"
```

## Azure API Management

See [07-pattern-apim-gateway.md](07-pattern-apim-gateway.md) for full details.

**Summary**: APIM is the **recommended enterprise front door** for MCP on Azure. Two built-in modes:
1. **REST-to-MCP**: Transform API operations into MCP tools automatically
2. **MCP Proxy**: Add auth, rate limiting, and monitoring in front of existing MCP servers

APIM fronts any backend runtime — App Service, Functions, Container Apps, or Logic Apps.

## Logic Apps + API Center

### Overview

Logic Apps provides a **low-code path** to MCP server creation. Tools map to **connector actions** in Standard Logic Apps, and the MCP server is registered and discoverable through **Azure API Center**.

### Strength: Connector Ecosystem

The main value proposition is Logic Apps' massive connector catalog — **1,400+ connectors**, with particularly strong coverage for:

- **Microsoft 365**: Outlook, Teams, SharePoint, OneDrive, Planner, Excel
- **Dynamics 365**: Sales, Customer Service, Finance
- **Common SaaS**: Salesforce, ServiceNow, SAP, Slack, Jira
- **Data**: SQL Server, Cosmos DB, Dataverse, Azure Blob Storage

### How It Works

1. Open your API Center resource in the Azure portal
2. Under **Discovery > MCP**, select the Logic Apps tile
3. Pick a connector and select the actions you want as MCP tools
4. Configure tool descriptions and parameter sources (model-provided vs user-provided)
5. Register — API Center creates the MCP server backed by a Standard Logic App

### Preview Limitations

- One connector per MCP server
- One action per tool
- Built-in service provider-based connectors and custom connectors not yet supported
- Standard Logic Apps only (Consumption plan not supported)

### Reference

- [Create MCP Servers Based on Workflows — Azure Logic Apps](https://learn.microsoft.com/azure/logic-apps/create-mcp-server-api-center)

## Azure Container Apps

### When to Use

- You have a containerized MCP server (Docker image)
- You need sidecar patterns (e.g., logging, monitoring containers alongside MCP server)
- You want Kubernetes-like scaling without managing Kubernetes
- Code interpreter / sandboxed execution scenarios (dynamic sessions)

### Auth Considerations

Container Apps does NOT have EasyAuth. You must:
- Implement token validation in your application code (e.g., using MSAL middleware)
- Or place APIM in front as an auth gateway
- Or use Dapr integration for service-to-service auth

### Dynamic Sessions

Container Apps has a **dynamic sessions** feature for sandboxed code execution. While not MCP-specific, it's relevant for code interpreter tools:

- Spin up isolated containers per session
- Execute untrusted code safely
- Auto-cleanup after session ends

## Decision Framework

```
Building an enterprise MCP server on Azure?

Need governance, auth policy, throttling, observability?
  └── Yes → Azure API Management (enterprise front door + backend runtime)

Need low-code / connector-driven SaaS + M365 tools?
  └── Yes → Logic Apps + API Center (workflow-backed MCP)

Need simplest direct-code setup with zero auth code?
  └── Yes → App Service + EasyAuth (PRM served automatically)

Need serverless / event-driven?
  └── Yes → Azure Functions (McpToolTrigger or behind APIM)

Need container-native deployment?
  └── Yes → Azure Container Apps (behind APIM or bring-your-own auth)
```

## Cost Comparison (Rough Estimates)

| Platform | Minimum Cost | Notes |
|----------|-------------|-------|
| Azure Functions (Consumption) | ~$0/month (free tier) | Pay-per-execution, cold starts |
| Azure Functions (Flex) | ~$18/month | Always-ready instances available |
| App Service (Basic) | ~$55/month | Always running, no cold starts |
| APIM (Developer) | ~$50/month | Good for dev/test |
| APIM (Basic) | ~$155/month | Production, no VNet |
| Container Apps (Consumption) | ~$0/month (free tier) | Pay-per-use, similar to Functions |
| Logic Apps (Standard) | ~$0.000025/action | Pay-per-action, plus hosting plan |
