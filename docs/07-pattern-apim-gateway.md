# 7. Azure API Management: Enterprise Front Door for MCP

## Overview

Azure API Management (APIM) is the **recommended default** for hosting and governing MCP servers on Azure. It provides centralized auth policy, throttling, observability, and governance — and can front any backend runtime (App Service, Functions, Container Apps, Logic Apps).

APIM supports two built-in MCP modes:

1. **REST-to-MCP**: Turn any existing REST API into an MCP server (zero MCP server code)
2. **MCP Proxy**: Place APIM in front of an existing MCP server for auth, rate limiting, and monitoring

For simpler scenarios where enterprise governance is not needed, **App Service + EasyAuth** remains a valid direct-host option with zero auth code.

## Mode 1: REST API as MCP Server

APIM can automatically transform REST API operations into MCP tools.

```
┌──────────────┐     MCP Protocol     ┌──────────────┐     REST      ┌──────────────┐
│ MCP Client   │────────────────────▶│    APIM       │─────────────▶│ Existing     │
│ (VS Code)    │◀────────────────────│  (MCP layer)  │◀─────────────│ REST API     │
└──────────────┘                      └──────────────┘              └──────────────┘
```

**How it works**:
1. Import your REST API (OpenAPI spec) into APIM
2. APIM automatically maps each API operation to an MCP tool
3. Operation name becomes the tool name
4. Operation parameters become tool parameters
5. MCP clients connect to APIM's MCP endpoint and see the tools

**Example**: A REST API with `GET /restaurants?query={q}` becomes an MCP tool `get_restaurants(query: string)`.

## Mode 2: Proxy Existing MCP Server

Place APIM in front of an existing MCP server (FastAPI, Azure Functions, etc.) for centralized governance.

```
┌──────────────┐   MCP + Auth    ┌──────────────┐    MCP       ┌──────────────┐
│ MCP Client   │───────────────▶│    APIM       │────────────▶│ MCP Server   │
│              │◀───────────────│ (JWT + rate   │◀────────────│ (App Service)│
└──────────────┘                │  limiting)    │             └──────────────┘
                                └──────────────┘
```

APIM handles:
- Token validation (JWT + Entra ID)
- Rate limiting and quotas
- Request/response logging
- Subscription key management
- Caching

## Authentication Options

### Option 1: Subscription Key

Simplest approach — APIM issues a key, client includes it in headers.

```json
// VS Code mcp.json
{
  "servers": {
    "my-api": {
      "type": "remote",
      "url": "https://my-apim.azure-api.net/my-mcp-server",
      "transport": "streamable-http",
      "headers": {
        "Ocp-Apim-Subscription-Key": "${input:apimKey}"
      }
    }
  }
}
```

Use VS Code's `promptString` inputs with `"password": true` to avoid hardcoding:

```json
{
  "inputs": [
    {
      "id": "apimKey",
      "type": "promptString",
      "description": "APIM subscription key",
      "password": true
    }
  ]
}
```

### Option 2: Entra ID Token Validation

Use APIM's `validate-azure-ad-token` policy:

```xml
<inbound>
    <validate-azure-ad-token tenant-id="{tenant-id}">
        <client-application-ids>
            <application-id>aebc6443-996d-45c2-90f0-388ff96faa56</application-id>
            <!-- Add more allowed client IDs -->
        </client-application-ids>
    </validate-azure-ad-token>
</inbound>
```

This validates:
- Token was issued by the specified Entra tenant
- Token's `appid`/`azp` is in the allowed list
- Token is not expired
- Token signature is valid

### Option 3: APIM Credential Manager (Outbound)

For backend APIs that require their own OAuth tokens, APIM can obtain and inject tokens:

```xml
<inbound>
    <!-- Validate the incoming MCP client's token -->
    <validate-azure-ad-token tenant-id="{tenant-id}" />
    
    <!-- Get a token for the backend API -->
    <get-authorization-context
        provider-id="entra-provider"
        authorization-id="backend-auth"
        context-variable-name="backendToken" />
    
    <!-- Replace the Authorization header with the backend token -->
    <set-header name="Authorization" exists-action="override">
        <value>@("Bearer " + ((Authorization)context.Variables.GetValueOrDefault("backendToken"))?.AccessToken)</value>
    </set-header>
</inbound>
```

This pattern separates concerns:
- **Inbound**: Validate the MCP client's identity
- **Outbound**: Authenticate to the backend with APIM's credentials

## Rate Limiting and Quotas

Critical for MCP servers that could be called by many agents:

```xml
<inbound>
    <!-- Rate limit per subscription key: 100 calls per minute -->
    <rate-limit calls="100" renewal-period="60" />
    
    <!-- Or rate limit per client identity -->
    <rate-limit-by-key
        calls="50"
        renewal-period="60"
        counter-key="@(context.Request.Headers.GetValueOrDefault("Authorization","").AsJwt()?.Claims["appid"].FirstOrDefault())" />
</inbound>
```

## Monitoring and Logging

APIM provides built-in observability:

- **Azure Monitor**: Request metrics, latency, error rates
- **Application Insights**: Distributed tracing with correlation IDs
- **Diagnostic logs**: Full request/response bodies (configurable)

```xml
<inbound>
    <!-- Add correlation ID for tracing -->
    <set-header name="X-Correlation-Id" exists-action="skip">
        <value>@(context.RequestId.ToString())</value>
    </set-header>
</inbound>
```

## Discovery via Azure API Center

For enterprises with multiple MCP servers, **Azure API Center** acts as a registry:

- Register all MCP servers (APIM-hosted and external)
- Categorize by business domain, environment, owner
- MCP clients can discover available servers through the API Center catalog
- Governance: track API versions, deprecation, compliance status

## APIM Tier Availability

MCP server features are available across all APIM tiers:

| Feature | Developer | Basic | Standard | Premium |
|---------|-----------|-------|----------|---------|
| REST-to-MCP | Yes | Yes | Yes | Yes |
| MCP Proxy | Yes | Yes | Yes | Yes |
| JWT Validation | Yes | Yes | Yes | Yes |
| Rate Limiting | Yes | Yes | Yes | Yes |
| Credential Manager | Yes | Yes | Yes | Yes |

## When to Use APIM vs Direct Hosting

APIM is the **default recommendation** for enterprise MCP on Azure. Direct hosting (App Service + EasyAuth, Functions) is appropriate for simpler or internal-only scenarios.

| Scenario | Use APIM | Use Direct (App Service/Functions) |
|----------|----------|-----------------------------------|
| Enterprise MCP with governance needs | **Yes (default)** | No |
| Existing REST APIs to expose as MCP | Yes | No |
| Centralized auth for multiple MCP servers | Yes | No |
| Rate limiting required | Yes | Implement yourself |
| Multiple backends behind one MCP endpoint | Yes | Complex |
| Simple single MCP server, low governance | Possible but overhead | **Yes** |
| Quick prototype / dev-test | Possible | **Yes** |
| Need EasyAuth + PRM (zero auth code) | N/A (APIM has own auth) | Yes |

## Key Takeaway

> **APIM is the best default way to expose and govern MCP on Azure.** It provides centralized auth, rate limiting, monitoring, and controlled product exposure. Your tools still execute in a backend runtime (App Service, Functions, Container Apps, Logic Apps) — APIM is the enterprise front door. For simpler scenarios, App Service + EasyAuth remains the fastest direct-code path.
