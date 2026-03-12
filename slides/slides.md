---
marp: true
theme: default
paginate: true
size: 16:9
style: |
  section {
    font-family: 'Segoe UI', system-ui, sans-serif;
    padding: 25px 40px 20px 40px;
    font-size: 26px;
  }
  section h1 {
    margin-top: 0;
    margin-bottom: 0.2em;
    font-size: 1.4em;
  }
  section p {
    margin-top: 0.3em;
    margin-bottom: 0.3em;
  }
  section pre {
    margin-top: 0.3em;
    margin-bottom: 0.3em;
  }
  section ul, section ol {
    margin-top: 0.2em;
    margin-bottom: 0.2em;
  }
  section blockquote {
    margin-top: 0.3em;
    margin-bottom: 0.3em;
  }
  section table {
    margin-top: 0.3em;
    margin-bottom: 0.3em;
  }
  section.lead h1 {
    font-size: 2.5em;
  }
  section.lead h2 {
    font-size: 1.4em;
    font-weight: 400;
    color: #555;
  }
  code {
    font-family: 'Cascadia Code', 'Fira Code', monospace;
  }
  table {
    font-size: 0.78em;
  }
  .columns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1em;
  }
  section.demo h1 {
    color: #0078d4;
  }
  section.demo::before {
    content: 'DEMO';
    position: absolute;
    top: 20px;
    right: 30px;
    background: #0078d4;
    color: white;
    padding: 4px 16px;
    border-radius: 4px;
    font-size: 0.7em;
    font-weight: 600;
  }
  blockquote {
    border-left: 4px solid #0078d4;
    padding: 0.2em 0 0.2em 1em;
    color: #333;
    font-style: italic;
    margin-top: 0.3em;
    margin-bottom: 0.3em;
  }
  .danger {
    color: #d13438;
    font-weight: 600;
  }
  .small {
    font-size: 0.75em;
  }
---

<!-- _class: lead -->

# Building MCPs with Entra

## Design Choices

**Merill Fernando** | Identity, Consent, Authorization, Auditability

<!-- 
SPEAKER NOTES:
Welcome. Today we're going to talk about what happens when you take MCP — the Model Context Protocol — and bring it into the enterprise, where identity and governance aren't optional. We'll cover the auth spec, how Entra ID fits into it, auth options for both stdio and remote MCP servers, the Graph MCP Server as a reference architecture, the new Agent ID principal type, and 36 pitfalls I've documented from real deployments. Let's dive in.
-->

---

# What You'll Walk Away With

1. **How MCP auth works** — PRM, ASM, CIMD (SEP-991), DCR, Resource Indicators, and how the spec evolved
2. **Where Entra fits (and doesn't)** — what's supported, what's not (CIMD, DCR), and why
3. **Auth model first** — stdio vs remote auth options, decision trees, choose before you build
4. **Reference architecture** — Microsoft Graph MCP Server as the exemplar, then apply it to your API
5. **Entra Agent ID** — the new `ServiceIdentity` principal for AI agents
6. **Which Azure platform** — Functions vs App Service vs APIM vs Container Apps
7. **How to audit and scale** — Graph Activity Logs, Sentinel, multi-tenant, caching
8. **What to watch out for** — 36 documented pitfalls from real deployments

<!-- 
SPEAKER NOTES:
Here's the roadmap. We'll start with auth concepts — two layers of auth, stdio options, remote options — then dive into the specs, then decision trees, then the reference architecture, then implementation. Each section connects — the auth model informs the spec choices, which inform the architecture.
-->

---

# What is MCP?

**Model Context Protocol** — an open standard for connecting AI agents to tools, data, and services.

Think of it as **"USB-C for AI"** — a universal interface between agents and the world.

| Primitive | Purpose | Example |
|-----------|---------|---------|
| **Tools** | Functions the agent can invoke | "Search emails", "Create ticket" |
| **Resources** | Data the agent can read | File contents, database records |
| **Prompts** | Reusable prompt templates | "Summarize this document as..." |

**Protocol**: JSON-RPC 2.0 over two transports:
- **stdio** — local process (stdin/stdout)
- **Streamable HTTP** — remote server over HTTPS

<!-- 
SPEAKER NOTES:
MCP was created by Anthropic, now under Linux Foundation governance. The key insight: separate "how to connect to tools" from "how to talk to the LLM." This lets any agent connect to any tool through a standard interface. JSON-RPC 2.0 is the wire format — same as LSP, which many of you have used.
-->

---

# Why Enterprise Identity Matters

| Concern | Developer Tools | Enterprise |
|---------|----------------|------------|
| **Who is calling?** | Person at keyboard | User, agent, another agent, scheduled job |
| **What can they access?** | Whatever user has locally | Scoped by role, tenant, data residency |
| **Who approved this?** | User installed it | IT admin, Conditional Access |
| **Can we audit it?** | Log files maybe | SIEM, correlatable, compliant |
| **What if it goes wrong?** | User notices | Thousands of users silently affected |

> **MCP was designed for simplicity. Enterprises demand governance.**
> This talk is about bridging that gap with Microsoft Entra ID.

<!-- 
SPEAKER NOTES:
MCP was born in the developer tools world — Claude Desktop, VS Code, Cursor. A single user runs tools locally. Enterprise changes everything. The fundamental tension is that MCP was designed for simplicity, but enterprises need governance. That's what this talk is about.
-->

---

# stdio vs Remote: Why Auth Matters

```
stdio (local):                     Streamable HTTP (remote):

┌──────────────┐                   ┌──────────────┐  HTTPS  ┌──────────────┐
│  MCP Client  │                   │  MCP Client  │────────▶│  MCP Server  │
│  (VS Code)   │                   │  (VS Code /  │◀────────│  (cloud)     │
│      │       │                   │   Foundry)   │         │              │
│  stdin/stdout│                   └──────────────┘         └──────────────┘
│      │       │
│  ┌───▼──────┐│                   Auth required:
│  │MCP Server││                   - Who is calling?
│  │(process) ││                   - Are they allowed?
│  └──────────┘│                   - What scopes do they have?
└──────────────┘                   - Is the token valid?

Auth: NOT needed                   Auth: REQUIRED
(same machine, same user)          (network boundary, multi-user)
```

**This talk focuses primarily on remote MCP servers** — but stdio auth matters too. Let's look at both.

<!-- 
SPEAKER NOTES:
With stdio, the MCP server is a child process on your machine. It inherits your local credentials, your env vars, your filesystem permissions. Transport auth isn't an issue because there IS no network boundary. But the MCP server may still need credentials for downstream systems — that's a separate question we'll cover next. When the MCP server is remote — hosted in the cloud, shared across users — now you need transport auth AND downstream auth. Let's break down both layers.
-->

---

# Auth Has Two Layers

Every MCP auth decision starts here:

```
┌────────────────────────────────────────────────────────────────────┐
│  Layer 1: Transport Auth                                           │
│  "How does the caller authenticate TO the MCP server?"             │
│                                                                    │
│  stdio:   N/A — no network, no transport auth                      │
│  remote:  OAuth 2.0 (delegated or app-only) / API key / anonymous  │
└────────────────────────────────────────────────────────────────────┘
                              ▼
┌────────────────────────────────────────────────────────────────────┐
│  Layer 2: Downstream Auth                                          │
│  "How does the MCP server authenticate to BACKEND resources?"      │
│                                                                    │
│  OBO token exchange │ Managed identity │ WIF │ Stored secret/cert  │
│  Host credential reuse │ Interactive sign-in │ None                │
└────────────────────────────────────────────────────────────────────┘
```

**stdio** skips Layer 1 entirely — only Layer 2 matters.
**Remote** must solve both layers.

<!-- 
SPEAKER NOTES:
Before we dive into specs and patterns, let's establish a mental model. Every MCP auth scenario involves two distinct layers. Layer 1 is transport auth — how the caller proves its identity to the MCP server itself. For stdio, this layer doesn't exist — there's no network boundary. For remote servers, this is where OAuth comes in. Layer 2 is downstream auth — how the MCP server gets credentials for backend resources like Graph, your database, or external APIs. Both stdio and remote servers may need downstream auth. Understanding these two layers makes every auth option we'll discuss easy to place. Let's start with stdio.
-->

---

# stdio MCP: Auth Options

How does a **local MCP server** get credentials for downstream systems?

| # | Option | How It Works | Example |
|---|--------|-------------|---------|
| 1 | **Anonymous / public MCP** | No auth needed — data is public | Playwright MCP Server (browser automation, no credentials) |
| 2 | **Host/tool credential discovery** | MCP server detects tokens stored by host tooling | Azure MCP Server uses `DefaultAzureCredential` (Azure CLI / azd / VS Code credentials) |
| 3 | **Interactive user sign-in (MSAL)** | User sees browser prompt, signs in via public client flow | Custom MCP server with `acquireTokenInteractive()` |
| 4 | **Host token reuse / brokerage** | Host passes its own token to the MCP server | Host injects token via env var or stdin config |
| 5 | **App-only confidential client** | MCP server uses client ID + certificate from user's profile | Daemon-style auth with cert in `~/.config/` |

> Option 2 is the cleanest enterprise dev story — no secrets, no prompts.
> Option 5: **Possible, not preferred** — holding confidential credentials in a local desktop process is usually not the first recommendation.

<!-- 
SPEAKER NOTES:
Five options for local MCP servers. Start at the top. Anonymous is simple — the MCP server doesn't need any credentials at all. Playwright MCP Server is a good example — it automates a local browser, no auth needed. Option 2 is the one I want you to remember — the Azure MCP Server is a great example. You run 'az login' once, and the MCP server automatically discovers those credentials through DefaultAzureCredential. No secrets, no prompts, seamless. Option 3 is interactive — the user gets a browser popup, signs in, and the MCP server stores the token. Option 4 is host-mediated — the host application passes a token it already has. Option 5 is the edge case — the MCP server holds its own certificate or secret. This works but think about it: you're storing confidential credentials on a developer's desktop. That's a valid concern. Mark it as possible, not preferred.
-->

---

# Remote MCP: Auth Options

How does a **caller authenticate to a remote MCP server**?

| # | Option | Identity Flow | When to Use |
|---|--------|--------------|-------------|
| 1 | **Anonymous or API key** | No Entra involved | Microsoft Learn Docs MCP, internal-only networks |
| 2 | **Delegated auth (OAuth)** | User/agent identity flows through | User-specific data, consent required |
| 3 | **App-only auth (client_credentials)** | MCP server acts under its own identity | Autonomous jobs, no user context needed |

**Delegated** = the main enterprise path (identity preserved end-to-end).
**App-only** = managed identity, WIF, or Key Vault. Better: use **Agent ID** (covered later).

**Downstream auth** (Layer 2): OBO exchange, managed identity, WIF, cert/secret in Key Vault.

> **Plan-tier callout**: Some MCP clients (e.g., Claude, OpenAI) gate custom remote connectors by plan tier. Claude free tier: only one custom connector. Validate product-plan limits before choosing direct Entra auth.

<!-- 
SPEAKER NOTES:
Now remote. Three options for how the caller authenticates to the MCP server itself. Anonymous is rare in enterprise but valid for public tools — Microsoft Learn Docs MCP is a good example — or internal VNet-only deployments. Delegated auth is the main path — the user's identity flows through, you get consent, you get audit trails, you get Conditional Access. App-only is for when there's no human in the loop — a scheduled job, an autonomous agent. The MCP server authenticates to backends using its own credentials.

One important note about product constraints: if you're planning to have MCP clients authenticate directly to Entra, be aware that some products limit this. Claude's free tier only allows one custom connector. Enterprise rollout planning should verify the product tier supports the number of custom connections you need. This affects your architecture choices.

The better pattern for autonomous scenarios, which we'll cover shortly, is Agent ID — where the agent has its own enterprise identity rather than the MCP server holding embedded secrets. Let's now look at the specs that make all of this work.
-->

---

# MCP Auth Spec: The Key RFCs

The MCP auth specification is built on five standards:

| RFC / Draft | Name | MCP Role | Requirement |
|-----|------|----------|-------------|
| **RFC 9728** | Protected Resource Metadata | MCP server advertises auth requirements | **MUST** |
| **RFC 8414** | Authorization Server Metadata | Auth server advertises endpoints | **MUST** (or OIDC) |
| **RFC 8707** | Resource Indicators | Client binds token to specific server | **MUST** |
| **CIMD draft** | Client ID Metadata Document | Client publishes metadata at HTTPS URL | **SHOULD** |
| **RFC 7591** | Dynamic Client Registration | Auto-register OAuth clients | **MAY** |

Key insight: **MCP server = OAuth resource server** (not auth server)

The MCP server doesn't issue tokens — it validates them. The auth server (Entra ID) issues tokens.

<!-- 
SPEAKER NOTES:
The latest MCP auth spec is built on five standards. The most important shift from the earlier March 2025 spec is that PRM is now a MUST — every MCP server must serve a Protected Resource Metadata document. The second big shift: the MCP server is explicitly a resource server, not an auth server. Notice the bottom two rows — CIMD is now the recommended client registration method (SHOULD), and DCR has been downgraded to MAY. This change came from SEP-991, which we'll cover shortly.
-->

---

# MCP Auth Spec Evolution

| Aspect | March 2025 | June 2025 | Latest (SEP-991) |
|--------|-----------|-----------|-------------------|
| **PRM (RFC 9728)** | Not mentioned | **MUST** | **MUST** |
| **ASM (RFC 8414)** | Not mentioned | **MUST** | **MUST** (or OIDC) |
| **Resource Indicators** | Not mentioned | **MUST** | **MUST** |
| **CIMD** | Not mentioned | Not mentioned | **SHOULD** |
| **DCR (RFC 7591)** | SHOULD | SHOULD | **MAY** |
| **Server role** | Could be its own AS | Resource server | Resource server |
| **Discovery fallback** | Loose | ASM → OIDC | ASM → OIDC (explicit) |

The spec moved **toward Entra's model** — and the CIMD addition (SEP-991) makes DCR even less central.

<!-- 
SPEAKER NOTES:
Three columns, three eras. March 2025 was the original spec — loose, DCR-centric. June 2025 added PRM, ASM, resource indicators, and cleanly separated resource servers from auth servers. The latest spec (driven by SEP-991) is the big shift for client registration: CIMD — Client ID Metadata Documents — is now SHOULD, and DCR is downgraded to MAY. This is important because it introduces a third path between "pre-register everything" and "accept any client." Let me explain what CIMD is and why Entra still prefers pre-registration.
-->

---

# How MCP Auth Discovery Works

```
Client                MCP Server (EasyAuth)          Entra ID
  │                        │                            │
  │── POST /mcp ──────────▶│                            │
  │◀── 401 + PRM URL  ─────│                            │
  │                        │                            │
  │── GET PRM ────────────▶│                            │
  │◀── PRM JSON  ──────────│                            │
  │    (authorization_servers: [Entra])                 │
  │                        │                            │
  │── GET /.well-known/oauth-authorization-server ─────▶│
  │◀── 404 (Entra doesn't support ASM)   ───────────────│  ← Expected!
  │                                                     │
  │── GET /.well-known/openid-configuration  ───────────▶│
  │◀── OIDC metadata (authorize + token URLs)   ────────│  ← Fallback
  │                                                     │
  │   Registration: pre-registered client_id            │
  │   (CIMD & DCR not supported by Entra)               │
  │                                                     │
  │══ Browser: authorize + PKCE + resource ════════════▶│
  │◀═ Authorization code  ══════════════════════════════│
  │── POST /token (code + verifier + resource)  ────────▶│
  │◀── access_token   ──────────────────────────────────│
  │                        │                            │
  │── POST /mcp + Bearer ─▶│                            │
  │◀── MCP capabilities  ──│                            │
```

<!-- 
SPEAKER NOTES:
This is the complete auth flow. Steps 4-5: the client tries ASM first, gets 404 because Entra doesn't serve that endpoint, then falls back to OIDC discovery. After discovery, the client needs a client_id. The MCP spec now defines three paths: pre-registration, CIMD, and DCR. Entra only supports pre-registration — the client must already have a known app ID. The resource parameter (RFC 8707) is included in both the authorize and token requests. We'll see this live in the auth flow demo.
-->

---

# Client Registration: CIMD, DCR, and Entra

The MCP spec now defines **three** client registration methods (SEP-991):

| Method | Spec Level | How It Works | Entra Support |
|--------|-----------|--------------|---------------|
| **Pre-registration** | Always valid | Admin creates app reg ahead of time | **Yes** (native model) |
| **CIMD** | **SHOULD** | Client hosts metadata JSON at HTTPS URL; AS fetches it | **No** |
| **DCR** (RFC 7591) | **MAY** | Client auto-registers by POSTing metadata to AS | **No** |

**CIMD** (SEP-991): Client's `client_id` = HTTPS URL (e.g., `https://app.example.com/oauth/client.json`). Auth server fetches it for `client_name`, `redirect_uris`, etc.

**Why Entra supports neither CIMD nor DCR**:

| # | Enterprise Justification |
|---|--------------------------|
| 1 | **Tenant-scoped governance** — every app auditable, admin-reviewed |
| 2 | **Conditional Access + Consent** — policies require known app IDs |
| 3 | **Attack surface** — CIMD trusts remote metadata; DCR trusts self-asserted metadata |
| 4 | **SSRF risk** — CIMD requires auth server to fetch arbitrary URLs |

**Microsoft's bridge**: PRM (via EasyAuth) + pre-registered apps + `allowedClientApplications`

<!-- 
SPEAKER NOTES:
This slide replaces the old "Why no DCR" slide. The landscape has changed with SEP-991. The MCP spec now has three registration methods: pre-registration, CIMD, and DCR. CIMD is the new recommended path for open ecosystems — the client hosts a metadata document at an HTTPS URL, and the auth server fetches it to learn the client's name and redirect URIs. It's elegant for open ecosystems like Bluesky. But Entra supports neither CIMD nor DCR — and the reasons are similar for both. CIMD would mean Entra's token endpoints accepting arbitrary URLs as client_ids and fetching remote documents. That introduces SSRF risk, trust-policy questions, and bypasses Entra's governance model where every app is admin-reviewed. DCR has the same governance issues plus unbounded database management. Microsoft's answer remains: pre-register known clients, govern trust through the admin center.
-->

---

# Decision Tree: All MCP Auth Choices

```
What type of MCP server?
│
├── stdio / local
│   └── Need downstream auth?
│       ├── No → Anonymous local MCP (public data, no credentials)
│       └── Yes → How should local server get credentials?
│           ├── Reuse host/tool credentials ← RECOMMENDED
│           │   (DefaultAzureCredential, az login, VS Code session)
│           ├── Interactive user sign-in (MSAL public client)
│           ├── Host-passed token (host injects via env/config)
│           └── App-only credentials (cert/secret on disk)
│               ⚠️  Possible, not preferred
│
└── remote / HTTP
    └── Does caller need its own identity preserved?
        ├── Yes → Delegated auth (OAuth 2.0 + PKCE)
        │         User/agent identity flows end-to-end
        ├── No  → App-only auth (client_credentials)
        │         MCP server acts under its own identity
        └── Neither → Anonymous or API key
```

<!-- 
SPEAKER NOTES:
Here's your decision tree. Start at the top. stdio or remote? If stdio, the only question is whether you need downstream auth. If yes, prefer host credential discovery — it's the cleanest pattern. If remote, the key question is whether the caller's identity matters. If you're accessing user-specific data — their mail, their files, their org chart — you need delegated auth. If the MCP server is doing autonomous work with no user context, app-only. If it's a public tool, anonymous. This tree covers every scenario. Let's zoom into the remote branch.
-->

---

# Decision Tree: Remote Delegated vs App-Only

```
Is the action user-specific?
│
├── Yes → Delegated auth
│   └── Need enterprise governance?
│       └── Yes → Entra ID + pre-registered clients
│           └── Host/agent gets token for MCP server
│               └── MCP server needs to call downstream API?
│                   ├── Yes → OBO exchange (T1 → T2)
│                   └── No  → Use incoming token directly
│
└── No → App-only auth
    └── Who holds the credentials?
        ├── Azure-hosted workload → Managed Identity (no secrets!)
        ├── External workload    → Workload Identity Federation (WIF)
        └── Legacy / on-prem     → Key Vault secret or certificate
```

**Key insight**: For autonomous agents, prefer **Agent ID** (host/agent context)
over embedding secrets in the MCP server. Agent ID gives you governance,
audit trails, and a kill switch — stored credentials give you none of that.

<!-- 
SPEAKER NOTES:
Now the remote decision tree. Left branch: delegated. The user's identity flows through. For enterprise, this means Entra with pre-registered clients. The host gets a token scoped to the MCP server, sends it with the request. If the MCP server needs to call Graph or another API, it does an OBO exchange — never forwards the original token.

Right branch: app-only. The key question is where the credentials live. If you're in Azure, managed identity is the answer — no secrets to manage. External workloads use WIF. Only fall back to Key Vault secrets for legacy scenarios. And here's the important point: for autonomous AI agents, Agent ID is better than any of these. It gives the agent its own enterprise identity with governance, sponsors, and a kill switch. We'll cover Agent ID after we look at the reference architecture.
-->

---

<!-- _class: demo -->

# Reference Architecture: Microsoft Graph MCP Server

**URL**: `https://mcp.svc.cloud.microsoft/enterprise`
**App ID**: `e8c77dc2-69b3-43f4-bc51-3213c9d915b4`
**34 MCP-prefixed scopes** (e.g., `MCP.Mail.Read`, `MCP.Files.ReadWrite.All`)

VS Code config — that's it:
```json
{
  "servers": {
    "microsoft-graph": {
      "type": "remote",
      "url": "https://mcp.svc.cloud.microsoft/enterprise"
    }
  }
}
```

**No credentials. No API keys. Just a URL.**

Provisioning: `Grant-EntraBetaMCPServerPermission -ApplicationName VisualStudioCode`

<!-- 
SPEAKER NOTES:
Now let's look at the reference architecture — Microsoft's own Graph MCP Server. This isn't "Pattern 1 of three" — it's THE exemplar for how enterprise MCP auth should work. Study it even if you're building your own. Remote MCP, delegated only. The parent client's identity matters — the server doesn't carry its own client ID for auth. Admin-provisioned trust via PowerShell. MCP-specific scopes with MCP.* prefix. Zero secrets in client config. VS Code handles the entire OAuth flow through PRM discovery.

[DEMO: Open VS Code, show mcp.json, open Copilot Chat, type "List my recent emails", show tool invocation and results]

Notice: no consent prompt appeared. That's because the provisioning command pre-authorized VS Code for the MCP scopes. The admin did this once, and now every user in the tenant can use it silently.
-->

---

# Graph MCP Server: Why This Architecture Matters

**What to emulate**:

1. **Delegated-only for user data** — a human must be in the consent chain
2. **Separate scope namespace** — `MCP.*` prefix creates a distinct permission boundary
3. **Admin-provisioned trust** — IT stays in control via PowerShell
4. **No credentials in client config** — auth is fully dynamic via PRM
5. **Clear consent boundary** — auditable, scalable across clients

**Audit**: filter `MicrosoftGraphActivityLogs` by `AppId == "e8c77dc2-..."`

<!-- 
SPEAKER NOTES:
The Graph MCP Server is the reference architecture. Study it. The delegated-only model is a deliberate choice — Microsoft doesn't want autonomous agents silently accessing user mail without a human in the loop. The MCP prefix on scopes is smart — it creates a separate permission boundary so granting Mail.Read to an app doesn't automatically grant MCP.Mail.Read. The admin provisioning model keeps IT in control. Zero secrets in config means nothing to leak or rotate. But if you need autonomous agents or custom data sources, you need to build your own. Let's see how to replicate this pattern for your API.
-->

---

# Apply This Pattern to Your API

Replace Microsoft Graph with **your own protected API**:

**Variant A: MCP server IS the resource** (simpler)
```
MCP Client ──token(aud=MCP)──▶ Your MCP Server ──work──▶ DB/Service
```
- Token `aud` = your MCP server's app ID; define your own `MCP.*` scopes

**Variant B: MCP server fronts another API** (existing API)
```
MCP Client ──token(aud=MCP)──▶ Your MCP Server ──OBO──▶ Your API (own scopes)
```
- MCP server does OBO exchange; downstream API has its own scopes/roles

**In both variants**:
- Grant **Agent Identity Blueprint** access to the custom MCP scope
- Use `allowedClientApplications` (not `preAuthorizedApplications`) for agent clients
- Host agent gets token for MCP server → same delegated flow as Graph

<!-- 
SPEAKER NOTES:
Here's how you take the Graph reference architecture and apply it to your own API. Two variants. Variant A: your MCP server IS the resource — it receives the token, validates it, and does the work directly. This is simpler. Define your own MCP-prefixed scopes, set up allowedClientApplications, done. Variant B: your MCP server sits in front of an existing API. The MCP server gets a token scoped to itself, then does an OBO exchange to get a token for the downstream API. This is the right choice when you already have a well-defined API with its own permission model.

In both cases, the pattern is identical to Graph: delegated auth, pre-registered clients, admin-governed trust. The host agent — whether it's VS Code, Foundry, or Copilot Studio — gets a token for your MCP server and sends it with each request. If you're using Agent ID, grant the Agent Blueprint access to your MCP scope via app role assignment.
-->

---

# Where Agent ID Fits

**Agent ID extends this for enterprise agents** when no human is present:

```
Graph MCP pattern:         Agent ID extension:

User ─▶ Host ─▶ MCP        Agent (ServiceIdentity) ─▶ MCP
  └── delegated               └── client_credentials OR
      (user identity)             delegated via OBO
                                  (agent identity)
```

**Why Agent ID over app-only with stored credentials**:

| | App-only (stored cert/secret) | Agent ID |
|-|------------------------------|----------|
| **Identity** | Shared app registration | Per-agent instance |
| **Governance** | Manual revocation | Blueprint kill switch |
| **Accountability** | "Which app?" | "Which agent? Who sponsors it?" |
| **Audit** | App ID in logs | Agent ID + sponsor chain in logs |
| **Lifecycle** | App reg lifecycle | Agent-specific lifecycle |

> **Recommendation**: Run under the host/agent context (Agent ID), not with embedded secrets.

<!-- 
SPEAKER NOTES:
Here's where Agent ID fits in the story. The Graph MCP Server showed us delegated auth — a human signs in, their identity flows through. But what about autonomous agents with no human? That's where Agent ID comes in. It extends the same enterprise model.

The key comparison is Agent ID versus traditional app-only auth with stored credentials. With stored credentials, every instance shares one app registration, revocation is manual, and your audit logs just show an app ID. With Agent ID, each agent instance has its own identity, the blueprint provides a kill switch for all instances, sponsors establish accountability, and audit logs show exactly which agent did what and who's responsible. This is why we recommend Agent ID for autonomous scenarios rather than embedding secrets in the MCP server.
-->

---

# Entra Agent ID: `ServiceIdentity` Principal

Before Agent ID: agents used regular app registrations. **One app reg = one identity shared by all instances.** No way to distinguish individual agents.

**Entra Agent ID** introduces a **4th principal type**: `ServiceIdentity`

| Principal Type | `servicePrincipalType` | Use Case |
|---------------|----------------------|----------|
| Application | `Application` | Traditional apps, APIs |
| Managed Identity | `ManagedIdentity` | Azure resources |
| Legacy | `Legacy` | Pre-app-reg apps |
| **Service Identity** | **`ServiceIdentity`** | **AI agents** |

<!-- 
SPEAKER NOTES:
This is a fundamental addition to Entra's identity model. Before Agent ID, AI agents had to pretend to be regular apps. But a regular app registration is one identity shared by all instances. You can't distinguish "the Sales agent" from "the HR agent" if they share the same app reg. ServiceIdentity fixes this. Let me show you the architecture.
-->

---

# Agent ID: Blueprint + Instance Model

```
          ┌─────────────────────────────────────┐
          │    Agent Identity Blueprint         │
          │    ────────────────────────         │
          │    Holds OAuth credentials          │
          │    Template for a "kind" of agent   │
          │    Kill switch for all instances    │
          └────────┬──────────────┬─────────────┘
                   │              │
            ┌──────▼─────┐ ┌──────▼───────┐
            │ Agent      │ │ Agent        │
            │ Identity   │ │ Identity     │
            │ "Sales"    │ │ "Support"    │
            │            │ │              │
            │ Sponsors:  │ │ Sponsors:    │
            │  @alice    │ │  @bob        │
            │ Roles:     │ │ Roles:       │
            │  MCP.Access│ │  MCP.Access  │
            └────────────┘ └──────────────┘
```

- **Blueprint**: reusable template, holds credentials, governs all instances
- **Instance**: specific agent with own display name, sponsors, lifecycle
- **Sponsors**: users/groups responsible for the agent (chain of accountability)

<!-- 
SPEAKER NOTES:
It's a class-instance pattern. The blueprint is the "type" of agent — it holds the OAuth credentials and can be disabled to kill ALL instances. Each instance is a specific agent with its own sponsors. Sponsors are a new concept — they establish who is responsible for the agent. In Foundry, blueprints and instances are created automatically when you create and publish agents.
-->

---

# Agent Identity Auth Flows

**Attended (Delegated / OBO)** — agent acts on behalf of a signed-in user:
```
Token claims: { scp: "user_impersonation", sub: "user-oid", azp: "agent-app-id" }
```

**Unattended (client_credentials)** — agent acts under its own authority:
```
Token claims: { roles: ["MCP.Access"], sub: "agent-sp-id", azp: "agent-app-id" }
```

**Critical limitation**: `ServiceIdentity` principals **cannot** be added to `preAuthorizedApplications`.
Must use **app role assignments** + **`allowedClientApplications`** instead.

<!-- 
SPEAKER NOTES:
Agent identities support both flows. Delegated is when a human is in the loop — the token carries the user's identity AND the agent's identity. Client credentials is fully autonomous — no user, just the agent. The critical thing to remember: ServiceIdentity principals can't be pre-authorized the normal way. You must use app role assignments. This catches people off guard because it's a silent failure — the portal doesn't warn you.
-->

---

<!-- _class: demo -->

# Build Your Own: EasyAuth + PRM

Architecture:
```
┌──────────────┐  HTTPS + Bearer  ┌─────────────────────────────────┐
│  MCP Client  │ ────────────────▶│  Azure App Service              │
│  (VS Code /  │                  │  ┌───────────────────────────┐  │
│   Foundry)   │◀── 401 + PRM  ───│  │ EasyAuth v2               │  │
└──────────────┘                  │  │ (validates token,         │  │
                                  │  │  serves PRM,              │  │
       ┌──────────────┐           │  │  injects identity         │  │
       │  Entra ID    │           │  │  headers)                 │  │
       │  (tokens)    │           │  └─────────────┬─────────────┘  │
       └──────────────┘           │  ┌─────────────▼─────────────┐  │
                                  │  │ Your MCP Server           │  │
                                  │  │ (ZERO auth code)          │  │
                                  │  └───────────────────────────┘  │
                                  └─────────────────────────────────┘
```

**Key**: your code has **zero auth logic**. EasyAuth handles everything.

<!-- 
SPEAKER NOTES:
This is the pattern most of you will use for building your own MCP servers. EasyAuth v2 is Azure's built-in auth middleware. It sits in front of your app, validates tokens, serves the PRM document, and injects identity headers. Your MCP server code has zero auth logic. Let me show you the code.
-->

---

<!-- _class: demo -->

# Demo: Contoso Directory MCP Server

**`tools.ts`** — the slide-worthy code (zero auth):

```typescript
server.registerTool("search_employees", {
  title: "Search Employees",
  description: "Search the Contoso directory by name, department, role, or location",
  inputSchema: {
    query: z.string().describe("Search term"),
  },
}, async ({ query }) => {
  const caller = getCaller(); // reads identity from AsyncLocalStorage
  const results = employees.filter(e =>
    e.name.toLowerCase().includes(query.toLowerCase()) ||
    e.department.toLowerCase().includes(query.toLowerCase())
  );
  return { content: [{ type: "text",
    text: `Found ${results.length} employee(s):\n${formatResults(results)}\n_Searched by: ${caller.name}_`
  }] };
});
```

`getCaller()` reads EasyAuth headers — no MSAL, no token validation, no middleware.

<!-- 
SPEAKER NOTES:
DEMO TIME. Here's the actual code from our demo project. Notice: there's no auth middleware, no MSAL, no token validation code anywhere. The getCaller function reads from AsyncLocalStorage, which gets populated from EasyAuth's X-MS-CLIENT-PRINCIPAL headers in Express middleware.

[DEMO: Show server.ts and tools.ts side by side. Then switch to VS Code, add the server to mcp.json, and invoke "Who am I?" to show identity flowing through, then "Search for people in Platform department"]
-->

---

# EasyAuth + PRM: Critical Configuration

Four settings you **must** get right:

```bash
# 1. Runtime version ~2 (v1 doesn't enforce auth properly!)
az webapp auth update --runtime-version "~2"

# 2. Return 401 (not redirect — MCP clients need 401)
az webapp auth update --unauthenticated-client-action Return401

# 3. Enable PRM (Protected Resource Metadata)
az webapp config appsettings set \
  --settings "WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://$APP_ID/user_impersonation"

# 4. Allow VS Code as a client
# allowedClientApplications: ["aebc6443-996d-45c2-90f0-388ff96faa56"]
```

Miss any one of these → **auth silently breaks**.

<!-- 
SPEAKER NOTES:
These are the four things you must get right. Number 1 is the most dangerous — runtime version ~1 doesn't enforce auth properly, which is a security issue. Number 2 is the most common mistake — if you redirect instead of returning 401, MCP clients don't know what to do. Number 3 enables the PRM endpoint. Number 4 whitelists VS Code. I've seen teams spend days debugging because they missed ONE of these settings.
-->

---

# Supporting Both Users and Agents

**Delegated token** (VS Code user): `{ "scp": "user_impersonation", "name": "Jane Developer" }`
**App-only token** (Foundry agent): `{ "roles": ["MCP.Access"], "azp": "agent-app-id" }`

Your app registration needs:
1. **Scope**: `user_impersonation` (for delegated)
2. **App Role**: `MCP.Access` with `allowedMemberTypes: ["Application"]` (for agents)
3. **`allowedClientApplications`**: both VS Code + agent app IDs

Inspect `tokenType` to apply different authorization per caller type:
```typescript
const caller = getCaller();
if (caller.tokenType === "app-only" && !isAllowedTool(toolName)) {
  return { content: [{ type: "text", text: "Tool not available for agents" }] };
}
```

<!-- 
SPEAKER NOTES:
Your MCP server will likely need to handle both human users and autonomous agents. The token tells you which. Delegated tokens have a "scp" claim, app-only tokens have "roles". You can use this to apply different authorization — maybe agents can search but not delete. The app registration needs both a scope and an app role exposed.
-->

---

# Calling Downstream APIs: OBO Pattern

If your MCP server calls Microsoft Graph or other APIs on behalf of the user:

```
VS Code            MCP Server           Entra ID            Graph API
  │   token T1       │                     │                    │
  │─────────────────▶│                     │                    │
  │   (aud: MCP)     │  OBO exchange       │                    │
  │                  │  T1 ─▶ T2           │                    │
  │                  │────────────────────▶│                    │
  │                  │◀── T2  ─────────────│                    │
  │                  │  (aud: Graph)       │   call with T2     │
  │                  │─────────────────────────────────────────▶│
  │◀─────────────────│                                          │
```

> <span class="danger">NEVER forward the incoming token to downstream APIs.</span>
> The MCP spec explicitly forbids this. Always use OBO to get a new token.

<!-- 
SPEAKER NOTES:
This is one of the most critical security rules in MCP. If your server needs to call Graph or another API on behalf of the user, you MUST use the On-Behalf-Of flow to exchange the incoming token for a new one scoped to the downstream API. Never forward the original token. The MCP spec says this explicitly, and it's a fundamental OAuth principle — tokens are audience-bound.
-->

---

<!-- _class: demo -->

# Demo: The Auth Flow Live

Watch the discovery dance in real time:

```bash
# 1. Hit MCP without auth → 401 + PRM URL in WWW-Authenticate header
curl -v -X POST https://contoso-directory-mcp.azurewebsites.net/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"initialize","id":1}'

# 2. Fetch PRM → get authorization_servers (Entra tenant URL)
curl -s https://contoso-directory-mcp.azurewebsites.net/.well-known/oauth-protected-resource | jq .

# 3. Try ASM → 404 (expected — Entra doesn't support RFC 8414)
curl -s -o /dev/null -w "%{http_code}" \
  https://login.microsoftonline.com/{tid}/v2.0/.well-known/oauth-authorization-server

# 4. OIDC fallback → success! Get authorize + token endpoints
curl -s https://login.microsoftonline.com/{tid}/v2.0/.well-known/openid-configuration | jq .
```

<!-- 
SPEAKER NOTES:
DEMO TIME. Let me show you the actual HTTP requests. [Open terminal with pre-typed commands] First, we hit the MCP endpoint with no token — we get a 401 with the PRM URL in the WWW-Authenticate header. Then we fetch the PRM document — it tells us the auth server is Entra. Then we try ASM — 404, expected. Then OIDC discovery — success. This is exactly what VS Code does under the hood. Every MCP client that supports the spec does this same dance.
-->

---

# Hosting Your MCP Server

| Option | Role | Best For |
|--------|------|----------|
| **Azure API Management** | **Enterprise front door** (Recommended) | Auth policy, throttling, observability, governance |
| **Logic Apps + API Center** | **Low-code** MCP via workflow connectors | SaaS/M365 integration, business automation |
| **App Service + EasyAuth** | **Simple direct host**, zero auth code | Full framework control, quick setup |
| **Azure Functions** | Backend runtime (or direct host) | Serverless, event-driven tools (`McpToolTrigger`) |
| **Container Apps** | Backend runtime (or direct host) | Container-native, custom runtimes |

**APIM** is the best default for enterprise MCP on Azure — it fronts any backend runtime.
**Logic Apps** shines when your tools map to **connector actions** (M365, Salesforce, ServiceNow, etc.).
**App Service + EasyAuth** is the simplest direct-code option when you want less infrastructure.

<!-- 
SPEAKER NOTES:
Here's the hosting landscape. The key shift: APIM is the recommended enterprise front door for MCP on Azure. It gives you centralized auth policy, throttling, observability, and governance — and it can front any backend runtime. Your tools still execute in App Service, Functions, Container Apps, or Logic Apps behind APIM. Logic Apps is the low-code option — its strength is the massive connector ecosystem, especially for M365 and SaaS integration. App Service with EasyAuth remains the simplest direct-code option when you want zero auth code and less infrastructure. Functions and Container Apps are backend runtime choices — Functions for serverless event-driven tools, Container Apps for container-native workloads.
-->

---

# APIM: Enterprise Front Door for MCP

![APIM MCP PRM OAuth flow](assets/apim-mcp-prm-oauth.gif)

APIM acts as both **OAuth client** (to Entra ID) and **OAuth authorization server** (for MCP clients).
Reference: [`Azure-Samples/AI-Gateway/labs/mcp-prm-oauth`](https://github.com/Azure-Samples/AI-Gateway/tree/main/labs/mcp-prm-oauth)

<!-- 
SPEAKER NOTES:
This is the AI-Gateway sample from the Azure-Samples repo. It shows a production-grade APIM setup where APIM acts as both the OAuth client connecting to Entra ID and the OAuth authorization server for MCP clients like VS Code or Copilot Studio. It handles PRM, JWT validation, rate limiting, and monitoring — all in APIM policy. The backend MCP server is a Container App. This is as close to production-grade security for MCP servers as it gets. The sample includes Bicep templates, policy.xml for JWT validation, and a Jupyter notebook walkthrough. Two modes: REST-to-MCP transforms existing API operations into MCP tools automatically, and MCP Proxy adds governance in front of an existing MCP server.
-->

---

# Logic Apps: Low-Code MCP via Connectors

![Logic Apps MCP architecture](assets/logic-apps-mcp-architecture.png)

**Strength**: 1,400+ connectors — especially **Microsoft 365** (Outlook, Teams, SharePoint, OneDrive, Planner) plus SaaS systems (Salesforce, ServiceNow, Dynamics 365).

- **Workflow-backed MCP** — each tool maps to a Logic Apps connector action
- **Governed discovery** — register and discover MCP servers through **API Center**
- **Preview caveats** — one connector per server, one action per tool

<!-- 
SPEAKER NOTES:
Logic Apps gives you the low-code path to MCP. The main value prop is the connector ecosystem — over 1,400 connectors, with particularly strong coverage for Microsoft 365 services like Outlook, Teams, SharePoint, OneDrive, and Planner, plus common SaaS systems like Salesforce, ServiceNow, and Dynamics 365. You create an MCP server through the API Center portal, pick a connector, select the actions you want as tools, and it generates a Standard Logic App behind the scenes. The MCP server is registered in API Center for governed discovery. Current preview limitations: one connector per server, one action per tool, and built-in or custom connectors aren't supported yet. But for business automation teams that already use Logic Apps, this is the fastest path to exposing workflow capabilities as MCP tools.
-->

---

# Azure Hosting Platform Decision

```
Building an enterprise MCP server on Azure?
├── Need governance, auth policy, throttling, observability?
│   └── Yes ─▶ Azure API Management (front door + backend runtime)
├── Need low-code / connector-driven SaaS + M365 tools?
│   └── Yes ─▶ Logic Apps + API Center (workflow-backed MCP)
├── Need simplest direct-code setup with zero auth code?
│   └── Yes ─▶ App Service + EasyAuth (PRM served automatically)
├── Need serverless / event-driven?
│   └── Yes ─▶ Azure Functions (McpToolTrigger or behind APIM)
└── Need container-native?
    └── Yes ─▶ Container Apps (behind APIM or bring-your-own auth)
```

| | APIM | Logic Apps | App Service | Functions | Container Apps |
|-|------|-----------|-------------|-----------|----------------|
| **EasyAuth + PRM** | N/A | N/A | Yes | Yes | No |
| **Native MCP** | REST-to-MCP | Connector actions | Any framework | `McpToolTrigger` | Any image |

<!-- 
SPEAKER NOTES:
Here's the decision framework. Start at the top: if you need enterprise governance — auth policy, throttling, observability — APIM is your front door. Behind it, pick your backend runtime based on execution model. If you're a business automation team with connector-driven workflows, Logic Apps plus API Center gets you there with zero server code. If you want the simplest direct-code setup, App Service with EasyAuth gives you PRM automatically with zero auth code in your app. Functions for serverless event-driven tools. Container Apps for container-native workloads — but remember, no EasyAuth, so put APIM in front or bring your own auth.
-->

---

# Agent Platforms: How They Connect to MCP

| | AI Foundry | Copilot Studio | Agent 365 |
|-|-----------|----------------|-----------|
| **MCP support** | Yes (tools) | Yes (actions) | Yes (native) |
| **Auth methods** | 5 options | 3 options | Enterprise MCP |
| **Entra method** | `AgenticIdentityToken` | Manual OAuth | Admin-governed |
| **Agent ID** | Auto-created | Via admin center | Via M365 admin |
| **Best for** | Custom agents, code-first | Low-code, business users | M365 integration |

**Foundry** auth for MCP:
`connection_auth: { auth_type: "AgenticIdentityToken", audience: "api://..." }`

**Copilot Studio** auth for MCP:
Manual OAuth → configure tenant ID, client ID, scopes manually

**Agent 365** MCP:
Enterprise servers for Outlook, Calendar, Teams, SharePoint

<!-- 
SPEAKER NOTES:
Three Microsoft agent platforms, each with different MCP auth approaches. Foundry is the most flexible — five auth methods, including the new AgenticIdentityToken which automatically uses the agent's ServiceIdentity principal. Copilot Studio has three options, with Manual being the one for Entra. Agent 365 is the newest — enterprise MCP servers for M365 data, governed by M365 Admin Center. If you're building cross-platform, the key challenge is making sure your MCP server accepts tokens from all three.
-->

---

# Consent Patterns

```
Is the MCP client pre-authorized?
├── Yes (preAuthorizedApplications or app role assigned)
│   └── No consent prompt. Silent token.
│       Example: VS Code → Graph MCP Server
│
└── No
    ├── User consent allowed?
    │   ├── Yes → User sees consent dialog
    │   └── No  → "Needs admin approval" error
    │
    └── App-only (client_credentials)?
        └── Admin must assign app role
            └── No consent prompt
```

| Scenario | Consent Type | Who Approves |
|----------|-------------|--------------|
| VS Code → Graph MCP Server | Admin pre-provisioned | IT admin (PowerShell) |
| VS Code → your MCP server | Pre-authorized or user consent | Admin or user |
| Foundry agent → your MCP server | App role assignment | Admin |
| Multi-hop (MCP → Graph) | `knownClientApplications` | Bundled consent |

<!-- 
SPEAKER NOTES:
Consent is where developers struggle most. The decision tree matters. For VS Code to Graph MCP Server, consent is invisible because the admin already provisioned it. For your own MCP servers, you need to decide: pre-authorize VS Code, or let users consent? For Foundry agents, there's no user — the admin must assign the MCP.Access app role. For multi-hop scenarios where your MCP server calls Graph, use knownClientApplications to bundle consent so the user doesn't see two consent prompts.
-->

---

# Auditability Stack

| Layer | What It Captures | Where to Query |
|-------|-----------------|----------------|
| **Entra sign-in logs** | Who authenticated, which agent, delegated vs app-only | Entra admin center |
| **Graph Activity Logs** | Every Graph API call via MCP | Log Analytics, Sentinel |
| **EasyAuth logs** | Auth successes/failures at App Service level | App Service logs |
| **Foundry tracing** | Tool calls with arguments + results (OpenTelemetry) | Azure Monitor |
| **Sentinel** | Cross-signal correlation, detection rules | Microsoft Sentinel |

**New**: Agent-specific sign-in log filtering — filter by `Agent type: "Agent Identity"` or `Is Agent: "Yes"`.

**KQL for Graph MCP Server activity**:
```kusto
MicrosoftGraphActivityLogs
| where AppId == "e8c77dc2-69b3-43f4-bc51-3213c9d915b4"
| project TimeGenerated, UserId, RequestMethod, RequestUri
```

<!-- 
SPEAKER NOTES:
Auditability is table stakes for enterprise. The good news: the existing Azure observability stack covers MCP well. Entra sign-in logs now have agent-specific filtering — you can see all ServiceIdentity sign-ins separately. Graph Activity Logs capture every Graph API call made through the MCP server. Foundry has OpenTelemetry tracing with tool call arguments and results. And all of this flows into Sentinel for cross-signal correlation. No built-in MCP-specific Sentinel detection rules exist yet, but you can build them.
-->

---

# Scalability Patterns

**Multi-tenant MCP server**:
- Use `/organizations` authority (not a single tenant ID)
- Validate `iss` claim per-tenant, maintain allowlist
- Bug: use tenant-specific endpoint for subsequent calls after initial sign-in

**Token caching** (MSAL L1 + L2):
- L1: in-memory (~7KB per user/scope pair)
- L2: Redis for shared state across instances
- Critical for OBO — without caching, every tool call triggers a token exchange

**Stateless vs stateful sessions**:
- **Stateless** (`sessionIdGenerator: undefined`): easy to scale, each request is independent
- **Stateful**: needs session affinity (ARR Affinity) or external session store (Redis)
- Recommendation: **start stateless**, add state only if your tools need it

<!-- 
SPEAKER NOTES:
Three scalability dimensions. Multi-tenant is important if you're building an ISV MCP server — you need to validate the tenant in every token and maintain an allowlist. Token caching is critical for OBO — without it, every tool call triggers a network round-trip to Entra. MSAL's two-level cache handles this. For session management, start stateless — it's simpler to scale and sufficient for most tools. Only go stateful if you need server-side session state, and then you'll need Redis or session affinity.
-->

---

# MCP Spec Compliance Checklist

**Your MCP server** (EasyAuth handles most of these):
- [ ] Serve PRM at `/.well-known/oauth-protected-resource` (RFC 9728) — **MUST**
- [ ] Include `resource_metadata` URL in `WWW-Authenticate` on 401 — **MUST**
- [ ] PRM endpoint exempt from auth — by design
- [ ] Support `resource` parameter (RFC 8707) — **MUST**
- [ ] **Never** forward client tokens to downstream APIs
- [ ] Validate `aud` claim matches your app

**Auth server** (Entra status):
- [ ] ASM (`/.well-known/oauth-authorization-server`) — **No** (OIDC fallback works)
- [ ] CIMD (SEP-991) — **No** (would require fetching arbitrary URLs)
- [ ] DCR (RFC 7591) — **No** (enterprise governance)
- [ ] PKCE — **Yes**

<!-- 
SPEAKER NOTES:
Here's your compliance checklist. If you use EasyAuth with PRM, most of these are handled automatically. The PRM endpoint, the WWW-Authenticate header, the token validation — all done by EasyAuth. What you need to handle: never forwarding tokens, and implementing per-tool authorization if needed. On the auth server side, Entra doesn't do ASM, CIMD, or DCR. ASM falls back to OIDC discovery. For client registration, the MCP spec's preferred order is pre-registered > CIMD > DCR > user prompt. Entra only supports the first option — and for enterprises, that's the right one.
-->

---

# Key Takeaways

1. **Choose auth model first** — stdio or remote? Delegated or app-only? Auth drives everything.
2. **MCP auth spec aligns well with Entra** — PRM + OIDC fallback + pre-registered apps works.
3. **Graph MCP Server is the reference architecture** — delegated-only, MCP.* scopes, admin trust, zero secrets.
4. **APIM is the default Azure front door for enterprise MCP** — auth policy, throttling, observability, governance.
5. **Logic Apps for low-code MCP** — 1,400+ connectors, especially strong for M365 and SaaS integration.
6. **EasyAuth + PRM for simplest direct setup** — zero auth code, four settings, any framework.
7. **Agent ID for autonomous agents** — `ServiceIdentity` with lifecycle, sponsors, audit.
8. **Never forward tokens** — always use OBO for downstream API calls.

<!-- 
SPEAKER NOTES:
Eight takeaways. Start with auth — choose your auth model before you pick a hosting platform. The Graph MCP Server is your reference architecture. For hosting, APIM is the recommended enterprise front door — it gives you centralized auth, throttling, and observability. Logic Apps is the low-code path when your tools map to connector actions, especially for M365 and SaaS integration. EasyAuth plus PRM remains the simplest direct-code option. Agent ID is the future for autonomous agents. And never forward tokens.
-->

---

# Resources

| Resource | URL |
|----------|-----|
| **MCP Auth Spec (latest)** | `modelcontextprotocol.io/specification/latest/basic/authorization` |
| **SEP-991 (CIMD)** | `modelcontextprotocol.io/seps/991-enable-url-based-client-registration-using-oauth-c.md` |
| **Graph MCP Server** | `learn.microsoft.com/graph/mcp-server/overview` |
| **EasyAuth + MCP** | `learn.microsoft.com/azure/app-service/configure-authentication-mcp` |
| **Functions MCP** | `learn.microsoft.com/azure/azure-functions/functions-mcp-tutorial` |
| **APIM MCP** | `learn.microsoft.com/azure/api-management/mcp-server-overview` |
| **Logic Apps MCP** | `learn.microsoft.com/azure/logic-apps/create-mcp-server-api-center` |
| **Entra Agent ID** | `learn.microsoft.com/graph/api/resources/agentidentity` |
| **Foundry MCP Auth** | `learn.microsoft.com/azure/foundry/agents/how-to/mcp-authentication` |
| **AI-Gateway APIM+MCP** | `github.com/Azure-Samples/AI-Gateway/tree/main/labs/mcp-prm-oauth` |
| **Demo Code + Knowledge Base** | *(link to your GitHub repo)* |

**This presentation's knowledge base**: 17 documents, 36 pitfalls, code samples, deployment scripts.

<!-- 
SPEAKER NOTES:
All of these are in the knowledge base, which I'll share after the talk. The knowledge base has 17 documents covering everything we discussed today in much more detail, including all 36 pitfalls with fixes, a step-by-step auth flow walkthrough, and the full demo code. Thank you!
-->

---

<!-- _class: lead -->

# Q&A

**Common questions I've seen**:
- "Can I use managed identity instead of EasyAuth?" → Yes for Container Apps, but you lose PRM
- "What about multi-tenant MCP servers?" → Use `/organizations`, validate `iss` per-tenant
- "How do I test locally without deploying?" → Run without EasyAuth, identity headers will be empty
- "Does Copilot Studio support PRM?" → Manual OAuth mode works, but requires manual config
- "When will Entra support CIMD or DCR?" → No public timeline
- "Can the MCP Server itself run as an Agent ID?" → While technically possible, MCP Servers are tools, not agents. Avoid this pattern to prevent confusion and maintain clear identity boundaries.

<!-- 
SPEAKER NOTES:
Let's open it up for Q&A. I've listed the five most common questions I get. But ask me anything — the knowledge base behind this talk has deep coverage of consent patterns, scalability, interoperability across vendors, and all 36 pitfalls.
-->
