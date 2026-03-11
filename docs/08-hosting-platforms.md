# 8. Azure Hosting Platform Comparison

## Platform Matrix

| Platform | MCP Support | Auth Model | Best For | Languages |
|----------|-------------|------------|----------|-----------|
| **Azure Functions** | Native bindings (`McpToolTrigger`) | EasyAuth v2 + PRM | Event-driven, serverless MCP tools | C#, Java, TypeScript, Python |
| **Azure App Service** | Any framework (FastMCP, etc.) | EasyAuth v2 + PRM | Full-framework MCP servers, complex logic | Any (Python, Node.js, .NET, Java) |
| **Azure API Management** | REST-to-MCP + MCP proxy | JWT validation, subscription keys, credential manager | API gateway, centralized governance | N/A (config-only) |
| **Azure Container Apps** | Run any MCP server image | Bring-your-own auth | Containerized MCP servers, microservices | Any |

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

**Summary**: APIM adds a governance layer on top of any MCP server or REST API. Two modes:
1. REST-to-MCP: Transform API operations into MCP tools automatically
2. MCP Proxy: Add auth, rate limiting, and monitoring to existing MCP servers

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
Do you have an existing REST API to expose?
  └── Yes → Azure API Management (REST-to-MCP)
  └── No ↓

Do you need serverless / event-driven?
  └── Yes → Azure Functions (native MCP bindings)
  └── No ↓

Do you need full framework control?
  └── Yes → Azure App Service
  └── No ↓

Do you need container-native deployment?
  └── Yes → Azure Container Apps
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
