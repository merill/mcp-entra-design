# 4. Entra Agent ID: The ServiceIdentity Principal

## The Problem Entra Agent ID Solves

Before Agent ID, AI agents had to authenticate using one of two existing principal types:

- **User principals**: Require a human to sign in. Doesn't work for autonomous agents.
- **Application/ServicePrincipal**: Designed for traditional apps. Coarse-grained: one app registration = one identity shared by all instances. No way to distinguish individual agent instances, no per-agent lifecycle management, no concept of "sponsors."

Entra Agent ID introduces a new principal type — **ServiceIdentity** — purpose-built for AI agents.

## The Four Principal Types in Entra

| Type | `servicePrincipalType` | Backed by App Reg? | Use Case |
|------|----------------------|---------------------|----------|
| **Application** | `Application` | Yes | Traditional apps, APIs, services |
| **Managed Identity** | `ManagedIdentity` | No | Azure resources (VMs, App Services) |
| **Legacy** | `Legacy` | No | Pre-app-registration apps |
| **Service Identity** | `ServiceIdentity` | No (linked to blueprint) | **AI agents** |

## Two-Tier Architecture: Blueprint + Identity

Agent identities follow a **class/instance pattern**:

```
┌─────────────────────────────────────┐
│  Agent Identity Blueprint           │
│  (agentIdentityBlueprintPrincipal)  │
│                                     │
│  - The "class" or "type" of agent   │
│  - Holds OAuth credentials          │
│  - Manages all instances            │
│  - Can be disabled to kill all      │
│    agent instances of this type     │
└──────────┬──────────┬───────────────┘
           │          │
     ┌─────┴────┐ ┌───┴──────┐
     │ Agent    │ │ Agent    │
     │ Identity │ │ Identity │
     │ (inst 1) │ │ (inst 2) │
     │ "Sales   │ │ "HR      │
     │  Agent"  │ │  Agent"  │
     └──────────┘ └──────────┘
       ServiceIdentity principals
```

### Blueprint

- Reusable governing template for a "kind" of agent
- Holds the OAuth credentials (secrets, certificates, or federated credentials via managed identity)
- Administers all associated agent identity instances
- Can be disabled by Microsoft if ToS violated (`disabledByMicrosoftStatus`)
- Graph API type: `agentIdentityBlueprintPrincipal`

### Identity (Instance)

- Represents a specific agent
- Created from a blueprint
- Has its own `displayName`, `sponsors`, and lifecycle
- Can be independently enabled/disabled
- Can be assigned app roles, group memberships, delegated permission grants
- Graph API type: `agentIdentity` (inherits from `servicePrincipal`)

## Key Properties

```json
{
  "@odata.type": "#microsoft.graph.agentIdentity",
  "id": "a1b2c3d4-...",
  "displayName": "Contoso Sales Agent",
  "servicePrincipalType": "ServiceIdentity",
  "agentIdentityBlueprintId": "65415bb1-...",
  "createdByAppId": "auto-set-by-entra",
  "accountEnabled": true,
  "sponsors": [
    { "@odata.type": "#microsoft.graph.user", "id": "user-guid" },
    { "@odata.type": "#microsoft.graph.group", "id": "group-guid" }
  ]
}
```

### Sponsors

A new concept unique to agent identities. Sponsors are users or groups who can manage the agent's lifecycle. This creates a chain of accountability:
- **Who created this agent?** -> The sponsor
- **Who is responsible for it?** -> The sponsor
- **Who can disable it?** -> The sponsor (or admin)

## Lifecycle

### Creation

**Via Microsoft Graph (beta)**:

```http
POST https://graph.microsoft.com/beta/servicePrincipals/microsoft.graph.agentIdentity

{
  "displayName": "My MCP Agent",
  "agentIdentityBlueprintId": "65415bb1-9267-4313-bbf5-ae259732ee12",
  "sponsors@odata.bind": [
    "https://graph.microsoft.com/v1.0/users/acc9f0a1-..."
  ]
}
```

**Permissions required**: `AgentIdentity.CreateAsManager` or `AgentIdentity.Create.All`

**Entra roles**: **Agent ID Administrator** or **Agent ID Developer**

**Via Azure AI Foundry (automatic)**:
- First agent in a project -> default blueprint + default identity created
- Unpublished agents share a project-level identity
- Published agents get a unique, dedicated identity

### Management

- View all agent identities in the Entra admin center (dedicated Agent IDs tab)
- Update display name, sponsors, enabled state via Graph API
- Assign app roles, group memberships, delegated permission grants
- Apply Conditional Access policies

### Revocation

- **Disable**: Set `accountEnabled: false` — agent can no longer obtain tokens
- **Delete**: Soft-delete to recycle bin, then permanent delete
- **Blueprint-level kill switch**: Disable the blueprint to revoke ALL instances of that agent type
- **Microsoft enforcement**: `disabledByMicrosoftStatus: "DisabledDueToViolationOfServicesAgreement"`

## How Agents Authenticate

Agent identities support two OAuth scenarios:

### Attended (Delegated / On-Behalf-Of)

The agent operates on behalf of a signed-in human user:
- Uses **delegated permissions** granted by the user
- Token contains both the user's identity (`sub`, `oid`) and the agent's identity (`azp`, `appid`)
- The agent can only do what the user has consented to

### Unattended (Application / Client Credentials)

The agent acts under its own authority:
- Uses **`client_credentials` flow**
- Token contains only the agent's identity
- Permissions come from app role assignments (not user consent)
- This is the flow used by Foundry agents calling MCP servers

```
Azure AI Foundry Agent
│
│ client_credentials flow
│ Token claims:
│   aud: api://my-mcp-server
│   azp: <agent-identity-app-id>
│   roles: ["MCP.Access"]
│
▼
MCP Server (EasyAuth validates token)
```

## Relationship to MCP Servers

### Configuring an MCP Server to Accept Agent Identities

From the FastAPI PR (#19), the pattern for accepting `ServiceIdentity` principals:

1. **Define an app role** on the MCP server's app registration:

```json
{
  "appRoles": [
    {
      "id": "unique-guid",
      "displayName": "MCP Access",
      "value": "MCP.Access",
      "allowedMemberTypes": ["Application"],
      "description": "Allows the agent to call MCP tools"
    }
  ]
}
```

2. **Assign the role to the agent identity's service principal**:

```bash
# First, create the service principal (commonly missed!)
az ad sp create --id <agent-client-id>

# Then assign the app role
az rest --method POST \
  --uri "https://graph.microsoft.com/v1.0/servicePrincipals/<mcp-sp-id>/appRoleAssignedTo" \
  --body '{
    "principalId": "<agent-sp-id>",
    "resourceId": "<mcp-sp-id>",
    "appRoleId": "<role-id>"
  }'
```

3. **Add to allowedClientApplications** in EasyAuth config

### Critical Limitation

**`ServiceIdentity` principals CANNOT be added to `preAuthorizedApplications`.**

This means the standard Entra pattern of pre-authorizing a client on the resource app's "Expose an API" page does not work for agent identities. You must use the app role assignment + `allowedClientApplications` pattern instead.

## Foundry Agent Identity Lifecycle

| Phase | Identity Used | Details |
|-------|---------------|---------|
| **Development** | Shared project identity | All unpublished agents in a Foundry project share one identity |
| **Testing** | Shared project identity | Same as development |
| **Publishing** | New unique identity | Foundry provisions a dedicated identity for the published agent |
| **Post-publish** | Dedicated identity | Must reassign RBAC permissions to the new identity |

**Critical**: When you publish an agent, it gets a new identity. All RBAC permissions (Storage Blob Data Contributor, app role assignments to MCP servers, etc.) must be **reassigned to the new identity**. The old shared identity's permissions don't transfer.

## Currently Supported for Agent Identity Auth

Only two tool types in Foundry support agent identity authentication:
- **MCP (Model Context Protocol)** servers
- **A2A (Agent-to-Agent)** connections

Other tool types (OpenAPI, Azure Functions) use different auth methods.

## Entra Admin Center Visibility

The Entra admin center now has a dedicated **Agent IDs** section showing:
- All agent identities in the tenant (from Foundry, Copilot Studio, etc.)
- Blueprint-to-instance relationships
- Enabled/disabled state
- Sponsor assignments
- Sign-in activity

This gives IT admins a single pane of glass for agent governance — something that was impossible when agents used regular app registrations.

## Entra Sign-In Logs for Agents

A new `agentSignIn` resource type appears in sign-in logs with agent-specific filtering:

**Entra admin center filters**:
- **Agent type**: "Agent ID user", "Agent Identity", "Agent Identity Blueprint", "Not Agentic"
- **Is Agent**: "Yes" / "No"

**Microsoft Graph API**:

```http
GET /beta/auditLogs/signIns?$filter=signInEventTypes/any(t: t eq 'servicePrincipal') and agent/agentType eq 'AgentIdentity'
```

## Key Takeaway

> **Entra Agent ID makes agents first-class citizens in enterprise identity.** They have their own principal type, their own lifecycle, their own audit trail, and their own governance controls. This is the foundation for building MCP servers that can reliably distinguish between "a human using VS Code" and "an autonomous Foundry agent" — and apply different policies to each.
