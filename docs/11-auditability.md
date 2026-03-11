# 11. Auditability and Observability

## Why Audit Matters for MCP

MCP gives agents the ability to **act** — read emails, create documents, query databases, trigger workflows. Without auditability, there's no way to answer:

- Which agent read Jane's emails at 3am?
- How many Graph API calls did our MCP server generate last month?
- Was the agent acting on behalf of a risky user?
- Did the agent try to access data it wasn't authorized for?

## Audit Stack

```
┌─────────────────────────────────────────────────┐
│               Microsoft Sentinel                │  ← SIEM / Detection
│  (KQL analytics, detection rules, workbooks)    │
├─────────────────────────────────────────────────┤
│          Microsoft Defender XDR                  │  ← Agent 365 tool traces
│  (Advanced Hunting, anomaly detection)          │
├──────────────┬──────────────┬───────────────────┤
│ Graph        │ Entra        │ Foundry           │  ← Data Sources
│ Activity     │ Sign-In      │ OpenTelemetry     │
│ Logs         │ Logs         │ Traces            │
├──────────────┼──────────────┼───────────────────┤
│ MCP tool     │ Token        │ Agent tool        │  ← What's Logged
│ invocations  │ issuance     │ calls, LLM        │
│ as Graph     │ & failures   │ spans, planning   │
│ API calls    │              │                   │
└──────────────┴──────────────┴───────────────────┘
```

## 1. Microsoft Graph Activity Logs

### What Gets Logged

Every request the Graph MCP Server makes to Microsoft Graph is logged in `MicrosoftGraphActivityLogs`. This is the most direct audit trail for the Graph MCP Server pattern.

### Setup

1. Requires **Entra ID P1/P2** license
2. Configure diagnostic settings in Azure Monitor
3. Send to: Log Analytics workspace, Storage Account, or Event Hub

### Key KQL Queries

**All MCP Server activity (last 30 days)**:

```kusto
MicrosoftGraphActivityLogs
| where TimeGenerated >= ago(30d)
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| project RequestId, TimeGenerated, UserId, RequestMethod, RequestUri, ResponseStatusCode
| order by TimeGenerated desc
```

**MCP activity by user**:

```kusto
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| summarize RequestCount = count(), 
            DistinctEndpoints = dcount(RequestUri),
            ErrorCount = countif(ResponseStatusCode >= 400)
  by UserId
| order by RequestCount desc
```

**Failed authorization attempts via MCP**:

```kusto
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| where ResponseStatusCode in (401, 403)
| summarize FailCount = count() by UserId, IPAddress, bin(TimeGenerated, 1h)
| where FailCount > 10
```

**Correlate MCP requests with sign-in logs**:

```kusto
MicrosoftGraphActivityLogs
| where TimeGenerated > ago(7d)
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| join kind=leftouter (
    union SigninLogs, AADNonInteractiveUserSignInLogs, AADServicePrincipalSignInLogs
    | where TimeGenerated > ago(7d)
  ) on $left.SignInActivityId == $right.UniqueTokenIdentifier
| project TimeGenerated, UserId, RequestUri, ResponseStatusCode, 
          ConditionalAccessStatus, RiskState
```

### Available Fields

| Field | Description | Example |
|-------|-------------|---------|
| `AppId` | Application making the request | `e8c77dc2-...` (MCP Server) |
| `UserId` | User on whose behalf the request was made | User GUID |
| `ServicePrincipalId` | Service principal ID (for app-only) | SP GUID |
| `RequestMethod` | HTTP method | `GET`, `POST` |
| `RequestUri` | Graph API endpoint called | `/me/messages` |
| `ResponseStatusCode` | HTTP response | `200`, `403` |
| `DurationMs` | Request duration | `145` |
| `IPAddress` | Client IP | `10.0.0.1` |
| `Scopes` | Token scopes | `MCP.Mail.Read` |
| `Roles` | Token roles | `MCP.Access` |
| `ClientAuthMethod` | 0=public, 1=secret, 2=cert | `0` |
| `SignInActivityId` | Links to sign-in logs | Correlation GUID |

## 2. Entra Sign-In Logs

### Four Log Types

| Type | Table | MCP Relevance |
|------|-------|---------------|
| Interactive user sign-ins | `SigninLogs` | First-time OAuth flow (user signs in) |
| Non-interactive user sign-ins | `AADNonInteractiveUserSignInLogs` | Token refresh, silent auth |
| Service principal sign-ins | `AADServicePrincipalSignInLogs` | Agent identity (client_credentials) |
| Managed identity sign-ins | `AADManagedIdentitySignInLogs` | Foundry project managed identity |

### Agent-Specific Filtering (New)

Entra now has `agentSignIn` resource type in sign-in logs:

**Entra admin center filters**:
- **Agent type**: "Agent ID user", "Agent Identity", "Agent Identity Blueprint", "Not Agentic"
- **Is Agent**: "Yes" / "No"

**Graph API**:

```http
GET https://graph.microsoft.com/beta/auditLogs/signIns
  ?$filter=signInEventTypes/any(t: t eq 'servicePrincipal') 
    and agent/agentType eq 'AgentIdentity'
```

### Filtering for MCP Sign-Ins

```kusto
// All sign-ins to your MCP server
SigninLogs
| where ResourceId == "<mcp-server-service-principal-id>"
| project TimeGenerated, UserPrincipalName, AppDisplayName, Status, 
          ConditionalAccessStatus, RiskLevelDuringSignIn

// Agent identity sign-ins (client_credentials)
AADServicePrincipalSignInLogs
| where ResourceDisplayName == "My MCP Server"
| project TimeGenerated, ServicePrincipalName, IPAddress, Status
```

## 3. Azure AI Foundry Tracing

Foundry uses **OpenTelemetry** for comprehensive agent tracing.

### What Gets Traced

When a Foundry agent calls an MCP tool, the trace captures:

| Span Type | Attributes |
|-----------|-----------|
| `execute_task` | Task planning, event propagation |
| `tool.call` | `tool.call.arguments`, `tool.call.results` |
| `llm_spans` | Model call that decided to invoke the tool |
| `agent_planning` | Why the tool was selected |
| `agent_to_agent_interaction` | Inter-agent communication (if A2A) |

### Setup

```python
from azure.ai.projects import AIProjectClient
from azure.monitor.opentelemetry import configure_azure_monitor

project_client = AIProjectClient(
    credential=DefaultAzureCredential(), 
    endpoint=os.environ["PROJECT_ENDPOINT"]
)

# Get Application Insights connection string from project
conn_string = project_client.telemetry.get_application_insights_connection_string()
configure_azure_monitor(connection_string=conn_string)

# Enable content recording (DISABLED by default for privacy)
os.environ["AZURE_TRACING_GEN_AI_CONTENT_RECORDING_ENABLED"] = "true"
```

### Where to View

- **Foundry portal**: Tracing tab — filter and step through spans
- **Azure Monitor Application Insights**: End-to-end transaction view
- **VS Code AI Toolkit**: Local OTLP-compatible collector
- **Aspire Dashboard**: Local development tracing

### Framework Integrations

- Semantic Kernel: Built-in OpenTelemetry support
- LangChain/LangGraph: Via `langchain-azure-ai` package
- OpenAI Agents SDK: Via `opentelemetry-instrumentation-openai-agents`

## 4. Agent 365 Observability

Agent 365 provides audit via **Microsoft Defender Advanced Hunting**.

### Capabilities

- Inspect trace logs of tool calls made by agents
- Monitor execution details: which tools invoked, parameters passed, outcomes
- Detect anomalies or unauthorized usage patterns

### Access

Microsoft Defender portal > Advanced Hunting > run KQL queries against Agent 365 telemetry.

*Note: Specific table names and query schema for Agent 365 in Defender are not yet publicly documented in detail.*

### Governance Controls

- Rate limits enforced at runtime
- Payload checks and security scans
- Centralized activation/deactivation in M365 Admin Center

## 5. Microsoft Sentinel Integration

### Sending Logs to Sentinel

The **Microsoft Entra ID data connector** sends all relevant logs:

| Log Type | Sentinel Table |
|----------|---------------|
| Interactive user sign-ins | `SigninLogs` |
| Non-interactive user sign-ins | `AADNonInteractiveUserSignInLogs` |
| Service principal sign-ins | `AADServicePrincipalSignInLogs` |
| Managed identity sign-ins | `AADManagedIdentitySignInLogs` |
| **Graph Activity Logs** | `MicrosoftGraphActivityLogs` |
| User risk events | `AADUserRiskEvents` |
| Risky service principals | `AADRiskyServicePrincipals` |

### Custom Detection Rules for MCP

**Unusual MCP call volume**:

```kusto
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| summarize RequestCount = count() by UserId, bin(TimeGenerated, 1h)
| where RequestCount > 100  // adjust threshold
```

**MCP access by risky users**:

```kusto
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| join AADRiskyUsers on $left.UserId == $right.Id
| where RiskState == "atRisk"
| project TimeGenerated, UserId, RequestUri, RiskState, ResponseStatusCode
```

**MCP access from unusual IPs**:

```kusto
let baseline = MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| where TimeGenerated between(ago(30d)..ago(1d))
| distinct UserId, IPAddress;
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| where TimeGenerated > ago(1d)
| join kind=leftanti baseline on UserId, IPAddress
| project TimeGenerated, UserId, IPAddress, RequestUri
```

### No Built-In MCP Detections (Yet)

As of current documentation, there are no pre-built Sentinel analytics rules specifically for MCP activity. You must create custom rules using the patterns above.

## 6. EasyAuth Logging

For MCP servers on App Service/Functions with EasyAuth:

### Log Sources

- **Application logs**: Auth traces in `/LogFiles/Application/`
- **Failed request tracing**: Look for `EasyAuthModule_32/64` in IIS traces
- **Real-time streaming**: `az webapp log tail --name myapp --resource-group myrg`

### Limitations

EasyAuth does NOT have a dedicated structured log table. Auth events are embedded in application logs and failed request traces. For structured auth logging, you need the Entra sign-in logs (above) or custom application-level logging.

## Audit Architecture Recommendation

```
For Graph MCP Server:
  Graph Activity Logs → Log Analytics → Sentinel

For Your Own MCP Server:
  Entra Sign-In Logs → Log Analytics → Sentinel
  + Application Insights (custom telemetry)

For Foundry Agents:
  OpenTelemetry → Application Insights
  + Entra Sign-In Logs (agent identity)

For Agent 365:
  Defender Advanced Hunting
  + Entra Sign-In Logs
```

## Key Takeaway

> **MCP audit in the Microsoft ecosystem is not a single system — it's a stack.** Graph Activity Logs tell you what Graph APIs were called. Entra sign-in logs tell you who authenticated. Foundry traces tell you why the agent chose a tool. Sentinel ties it all together for detection and response. Build your audit strategy as layers, not a single log source.
