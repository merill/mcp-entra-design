---
marp: true
theme: gaia
paginate: true
size: 16:9
header: '![](assets/microsoft-logo.png)'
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
    font-size: 2em;
  }
  section.lead h2 {
    font-size: 1.2em;
    font-weight: 400;
  }
  code {
    font-family: 'Cascadia Code', 'Fira Code', monospace;
  }
  table {
    font-size: 0.78em;
    border-collapse: separate;
    border-spacing: 0;
    border-radius: 12px;
    overflow: hidden;
    width: 100%;
    border: 1px solid rgba(0,0,0,0.08);
    box-shadow: 0 1px 4px rgba(0,0,0,0.06);
  }
  table th {
    background: linear-gradient(135deg, #1a1a2e, #16213e);
    color: #fff;
    font-weight: 600;
    text-transform: uppercase;
    font-size: 0.85em;
    letter-spacing: 0.5px;
    padding: 10px 14px;
    border: none;
  }
  table td {
    padding: 8px 14px;
    border: none;
    border-bottom: 1px solid rgba(0,0,0,0.06);
  }
  table tr:nth-child(even) td {
    background: rgba(0,120,212,0.05);
  }
  table tr:nth-child(odd) td {
    background: rgba(255,255,255,0.7);
  }
  table tr:last-child td {
    border-bottom: none;
  }
  table th:first-child {
    border-radius: 12px 0 0 0;
  }
  table th:last-child {
    border-radius: 0 12px 0 0;
  }
  table tr:last-child td:first-child {
    border-radius: 0 0 0 12px;
  }
  table tr:last-child td:last-child {
    border-radius: 0 0 12px 0;
  }
  .columns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1em;
  }
  blockquote {
    border-left: 4px solid #0078d4;
    padding: 0.5em 1.2em;
    font-style: italic;
    margin-top: 0.3em;
    margin-bottom: 0.3em;
    background: rgba(0, 120, 212, 0.06);
    border-radius: 0 10px 10px 0;
    max-width: 85%;
    font-size: 0.88em;
  }
  .danger {
    color: #d13438;
    font-weight: 600;
  }
  .small {
    font-size: 0.75em;
  }
  /* Microsoft logo top-right on non-lead slides via header */
  section:not(.lead) header {
    position: absolute;
    top: 20px;
    right: 40px;
    left: auto;
    width: auto;
    height: auto;
    padding: 0;
    margin: 0;
  }
  section:not(.lead) header img {
    width: 28px;
    height: 28px;
    display: block;
  }
  section.lead header {
    display: none;
  }
  /* Title slide author info */
  .author-info {
    font-size: 0.7em;
    margin-top: 0.5em;
  }
---

<!-- _class: lead -->

# Enterprise Authentication for AI Agents Using MCP Servers

![w:120](assets/microsoft-logo.png)

**Merill Fernando**
<span class="author-info">Principal Product Manager, Entra, Microsoft</span>

<!-- 
SPEAKER NOTES:
Welcome. MCP servers let AI agents connect to tools, APIs, and data  - but authentication is what determines whether those connections are secure and usable in the real world. This session explains how MCP servers work, how auth flows differ for local and remote servers, and how to design secure access patterns for AI agents in enterprise environments. This is a 20-minute talk, so we're going to move fast through concepts and give you a mental framework you can take home.
-->

---

# What You'll Walk Away With

1. **How MCP auth works**  - the two layers every MCP deployment must solve
2. **Auth options for local and remote MCP servers**  - five for stdio, three for remote
3. **The MCP auth spec**  - PRM, ASM, Resource Indicators, CIMD, DCR
4. **Decision trees**  - choose your auth model before you build
5. **How to think about agent identity**  - when the caller isn't a human
6. **A mental framework**  - for evaluating auth in any MCP scenario

<!-- 
SPEAKER NOTES:
Here's the roadmap. We'll start with what MCP is, then cover the two layers of auth, then walk through the options for local and remote servers, look at the spec, decision trees, and finish with how to think about auth when agents are the callers. Let's go.
-->

---

# From Chat to Agents

![h:450](assets/diagram-chat-to-agents.png)

**The shift**: AI went from answering questions to taking actions.
Tools like **MCP servers** and **CLI access** are what make agents actually do work for you.

<!-- 
SPEAKER NOTES:
Let's start with why we're all here. A year ago, AI was mostly chat. You ask a question, you get an answer, and then YOU go do the work. Agentic AI flips that. You describe a task, the agent plans the steps, and then it executes using tools. MCP servers, command-line access, API calls. The agent doesn't just tell you what to do, it does it. That's a huge shift. But the moment an agent starts taking actions on your behalf, through your APIs, in your infrastructure, the question of authentication becomes critical. Who authorized this? What can it access? That's what this talk is about.
-->

---

# What is MCP?

**Model Context Protocol** - an open standard for connecting AI agents to tools, data, and services.

Think of it as **"USB-C for AI"** - a universal interface between agents and the world.

| Primitive | Purpose | Example |
|-----------|---------|---------|
| **Tools** | Functions the agent can invoke | "Search emails", "Create ticket" |
| **Resources** | Data the agent can read | File contents, database records |
| **Prompts** | Reusable prompt templates | "Summarize this document as..." |

**Protocol**: JSON-RPC 2.0 over two transports:
- **stdio** - local process (stdin/stdout)
- **Streamable HTTP** - remote server over HTTPS

<!-- 
SPEAKER NOTES:
MCP was created by Anthropic, now under Linux Foundation governance. The key insight: separate "how to connect to tools" from "how to talk to the LLM." This lets any agent connect to any tool through a standard interface. JSON-RPC 2.0 is the wire format - same as LSP, which many of you have used. The two transports - stdio and Streamable HTTP - are what drive the entire auth story, because they have fundamentally different trust boundaries.
-->

---

# Why Identity Matters for Agents

| Concern | Developer Tools | Enterprise |
|---------|----------------|------------|
| **Who is calling?** | Person at keyboard | User, agent, another agent, scheduled job |
| **What can they access?** | Whatever user has locally | Scoped by role, tenant, data residency |
| **Who approved this?** | User installed it | IT admin, policy engine |
| **Can we audit it?** | Log files maybe | SIEM, correlatable, compliant |
| **What if it goes wrong?** | User notices | Thousands of users silently affected |

> **MCP was designed for simplicity. Enterprises demand governance.**
> Understanding auth is how you bridge that gap.

<!-- 
SPEAKER NOTES:
MCP was born in the developer tools world  - Claude Desktop, VS Code, Cursor. A single user runs tools locally. Enterprise changes everything. The fundamental tension is that MCP was designed for simplicity, but enterprises need governance. The caller might be a human, an autonomous agent, or a chain of agents calling each other. Auth is the foundation for answering: who is calling, what can they do, who approved it, and can we prove it later.
-->

---

# stdio vs Remote: Why Auth Matters

![w:1100](assets/diagram-stdio-vs-remote.png)

**These two transports create fundamentally different auth requirements.**

<!-- 
SPEAKER NOTES:
With stdio, the MCP server is a child process on your machine. It inherits your local credentials, your env vars, your filesystem permissions. Transport auth isn't an issue because there IS no network boundary. But the MCP server may still need credentials for downstream systems  - that's a separate question. When the MCP server is remote  - hosted in the cloud, shared across users  - now you need transport auth AND downstream auth. This distinction drives everything we'll discuss next.
-->

---

# Auth Has Two Layers

Every MCP auth decision starts here:

![w:1050](assets/diagram-two-layers.png)

**stdio** skips Layer 1 entirely  - only Layer 2 matters.
**Remote** must solve both layers.

<!-- 
SPEAKER NOTES:
This is the most important slide in the talk. Every MCP auth scenario involves two distinct layers. Layer 1 is transport auth  - how the caller proves its identity to the MCP server itself. For stdio, this layer doesn't exist. For remote servers, this is where OAuth comes in. Layer 2 is downstream auth  - how the MCP server gets credentials for backend resources like APIs, databases, or external services. Both stdio and remote servers may need downstream auth. Keep this two-layer model in mind  - it makes every auth option we'll discuss easy to place.
-->

---

# stdio MCP: Auth Options

How does a **local MCP server** get credentials for downstream systems?

| # | Option | How It Works | Example |
|---|--------|-------------|---------|
| 1 | **Anonymous / public** | No auth needed  - data is public | Playwright MCP (browser automation) |
| 2 | **Host credential discovery** | Server detects tokens from host tooling | CLI login tokens (`az login`, `gcloud auth`, `aws sso login`) |
| 3 | **Interactive sign-in** | User sees browser prompt, signs in | OAuth public client flow |
| 4 | **Host token reuse** | Host passes its own token to the server | Token injected via env var or config |
| 5 | **App-only credentials** | Server uses client ID + certificate/secret | Daemon-style auth with local credentials |

> Option 2 is the cleanest developer story  - no secrets, no prompts.
> Option 5: **Possible, not preferred**  - holding confidential credentials in a desktop process is risky.

<!-- 
SPEAKER NOTES:
Five options for local MCP servers. Start at the top. Anonymous is simple  - Playwright MCP automates a local browser, no auth needed. Option 2 is the one I want you to remember  - the server discovers tokens that already exist from CLI logins. You run your cloud CLI login once, and the MCP server automatically discovers those credentials. No secrets, no prompts, seamless. This works across cloud providers  - Azure CLI, Google Cloud CLI, AWS SSO  - any tooling that stores tokens locally. Option 3 is interactive browser sign-in. Option 4 is host-mediated token passing. Option 5 is storing secrets on the developer's machine  - valid but not ideal from a security posture standpoint.
-->

---

# Remote MCP: Auth Options

How does a **caller authenticate to a remote MCP server**?

| # | Option | Identity Flow | When to Use |
|---|--------|--------------|-------------|
| 1 | **Anonymous or API key** | No identity provider involved | Public tools, internal networks |
| 2 | **Delegated auth (OAuth)** | User/agent identity flows through | User-specific data, consent required |
| 3 | **App-only auth (client_credentials)** | Server acts under its own identity | Autonomous jobs, no user context needed |

**Delegated** = the main enterprise path. The caller's identity is preserved end-to-end.
**App-only** = workload identity, federated credentials, or stored secrets.

**Downstream auth** (Layer 2): Token exchange (OBO), workload identity, federated credentials, secrets.

> **Plan-tier callout**: Some MCP clients gate remote connectors by plan tier. Validate product limits before choosing your auth model.

<!-- 
SPEAKER NOTES:
Three options for how the caller authenticates to a remote MCP server. Anonymous is rare in enterprise but valid for public tools or VNet-only deployments. Delegated auth is the main path  - the user's identity flows through, you get consent, audit trails, and policy enforcement. App-only is for when there's no human in the loop  - a scheduled job, an autonomous agent. The server authenticates with its own credentials. One practical note: some MCP client products limit custom remote connectors on lower plan tiers. Check your product's limits before committing to an architecture.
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

The MCP server doesn't issue tokens  - it validates them. Your identity provider issues tokens.

<!-- 
SPEAKER NOTES:
The MCP auth spec is built on five open standards. The most important: PRM  - Protected Resource Metadata  - is a MUST. Every remote MCP server must serve a PRM document that tells clients where to get tokens. The MCP server is explicitly a resource server, not an auth server. It validates tokens; your identity provider  - whatever that is  - issues them. CIMD is the new recommended client registration method at SHOULD level, and DCR has been downgraded to MAY. These are open standards  - they work with any OAuth 2.0 compliant identity provider.
-->

---

# How MCP Auth Discovery Works

![w:680](assets/diagram-auth-discovery.png)

<!-- 
SPEAKER NOTES:
Here's the complete auth discovery flow. The client calls the MCP server, gets a 401 with a link to the PRM document. Fetches PRM  - learns which identity provider to use. Tries ASM discovery first. If that returns 404, falls back to OIDC discovery. Both are valid per the spec. After discovery, the client needs a client_id  - through pre-registration, CIMD, or DCR. Then it does a standard OAuth authorization code flow with PKCE and the resource parameter from RFC 8707. This is all standard OAuth  - any compliant identity provider can serve this role.
-->

---

# Client Registration: Three Methods

The MCP spec defines **three** client registration methods:

| Method | Spec Level | How It Works |
|--------|-----------|--------------|
| **Pre-registration** | Always valid | Admin creates app registration ahead of time |
| **CIMD** (SEP-991) | **SHOULD** | Client hosts metadata JSON at HTTPS URL; IdP fetches it |
| **DCR** (RFC 7591) | **MAY** | Client auto-registers by POSTing metadata to IdP |

**CIMD**: Client's `client_id` = HTTPS URL (e.g., `https://app.example.com/oauth/client.json`). The identity provider fetches it to learn redirect URIs, client name, etc.

**Trade-offs**:

| | Pre-registration | CIMD | DCR |
|-|------------------|------|-----|
| **Governance** | Full admin control | Trust based on URL ownership | Trust self-asserted metadata |
| **Friction** | Highest (manual setup) | Medium (publish a JSON file) | Lowest (fully automated) |
| **Security** | Admin-reviewed | URL trust model | Open registration risk |
| **IdP support** | Universal | Emerging | Varies |

> Most enterprise identity providers support pre-registration. CIMD and DCR support varies.

<!-- 
SPEAKER NOTES:
The MCP spec gives you three client registration options. Pre-registration is the traditional model  - an admin creates the app ahead of time. Every enterprise identity provider supports this. CIMD is the new approach from SEP-991  - the client publishes a metadata document at an HTTPS URL, and the identity provider fetches it. It's a middle ground between full governance and full automation. DCR is fully dynamic  - the client registers itself. The trade-off is clear: more automation means less governance. Enterprise identity providers tend to favor pre-registration because it keeps admins in control. Open ecosystems may lean toward CIMD or DCR. Know where your identity provider sits on this spectrum.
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
│           │   (CLI login tokens, IDE sessions, env credentials)
│           ├── Interactive user sign-in (OAuth public client)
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
Here's your decision tree. Start at the top. stdio or remote? If stdio, the only question is downstream auth. If yes, prefer host credential discovery  - reuse tokens from CLI logins or IDE sessions. If remote, the key question is whether the caller's identity matters. If you're accessing user-specific data  - their mail, their files  - you need delegated auth. If the server is doing autonomous work with no user context, app-only. If it's a public tool, anonymous. This tree covers every scenario. Let's zoom into the remote branch.
-->

---

# Decision Tree: Remote Delegated vs App-Only

```
Is the action user-specific?
│
├── Yes → Delegated auth
│   └── Need enterprise governance?
│       ├── Yes → Pre-registered clients with your identity provider
│       │   └── Host/agent gets token for MCP server
│       │       └── MCP server needs to call downstream API?
│       │           ├── Yes → Token exchange (OBO: T1 → T2)
│       │           └── No  → Use incoming token directly
│       └── No  → CIMD or DCR (open registration)
│           └── Same downstream auth choices apply
│
└── No → App-only auth
    └── Who holds the credentials?
        ├── Cloud-hosted workload → Workload/managed identity (no secrets!)
        ├── External workload    → Federated credentials (OIDC federation)
        └── Legacy / on-prem     → Stored secret or certificate
```

**Key insight**: For autonomous agents, prefer **agent-specific identity**
over embedding shared secrets. Agent identity gives you governance,
audit trails, and a kill switch  - stored credentials give you none of that.

<!-- 
SPEAKER NOTES:
Now the remote decision tree. Left branch: delegated. The user's identity flows through. For enterprise, this means pre-registered clients with your identity provider. If the MCP server needs to call another API, it does a token exchange  - never forwards the original token. Right branch: app-only. The key question is where the credentials live. If you're in a cloud platform, use workload identity  - no secrets to manage. External workloads use federated credentials via OIDC federation. Only fall back to stored secrets for legacy scenarios. And here's the key point for agents: rather than embedding shared secrets, give each agent its own identity with lifecycle management and accountability.
-->

---

# Calling Downstream APIs: Token Exchange

If your MCP server calls other APIs on behalf of the user:

![w:1050](assets/diagram-token-exchange.png)

> <span class="danger">NEVER forward the incoming token to downstream APIs.</span>
> The MCP spec explicitly forbids this. Always exchange for a new audience-bound token.

**Why**: Tokens are audience-bound. A token issued for your MCP server (`aud: MCP`) is not valid for a downstream API (`aud: API`). Forwarding it is a **confused deputy** vulnerability.

<!-- 
SPEAKER NOTES:
This is one of the most critical security rules in MCP. If your server needs to call another API on behalf of the user, you MUST exchange the incoming token for a new one scoped to the downstream API. This is called On-Behalf-Of or token exchange depending on your identity provider. Never forward the original token. The MCP spec says this explicitly. Tokens are audience-bound  - a token meant for your MCP server should never be accepted by a different API. Forwarding it creates a confused deputy attack where your server acts as an unauthorized intermediary.
-->

---

# Thinking About Agent Identity

When the caller is an **autonomous agent**, not a human:

![w:900](assets/diagram-agent-identity.png)

**What to ask about your identity provider**:

| Question | Why It Matters |
|----------|---------------|
| Can each agent instance have its own identity? | Per-agent audit trail vs shared app identity |
| Is there a lifecycle model (create, disable, delete)? | Kill switch for compromised agents |
| Who is accountable for the agent? | Sponsor/owner chain for governance |
| Can I scope permissions per agent? | Least privilege per agent role |
| Can I distinguish agent tokens from human tokens? | Different authorization policies |

> The future of enterprise auth includes agents as **first-class identity principals**, not just apps borrowing credentials.

<!-- 
SPEAKER NOTES:
This is where the industry is heading. When the caller is an autonomous agent, you face a new set of identity questions. Traditionally, agents used regular app registrations  - one identity shared by all instances. But that means you can't tell "the Sales agent" from "the HR agent" in your audit logs. The questions on this slide are what you should be asking your identity provider. Can each agent have its own identity? Is there a lifecycle model with a kill switch? Who is accountable? Can you scope permissions per agent? Several identity providers are introducing agent-specific identity types  - purpose-built principal types for AI agents with sponsors, lifecycle management, and per-instance audit trails. Regardless of provider, these are the right questions to ask.
-->

---

# Mental Model: Auth Checklist (1/2)

Before you build, answer these **seven questions** in order:

| # | Question | Drives |
|---|----------|--------|
| 1 | **stdio or remote?** | Whether Layer 1 (transport auth) exists at all |
| 2 | **Does the caller's identity matter?** | Delegated vs app-only vs anonymous |
| 3 | **Does the server call downstream APIs?** | Token exchange requirement |
| 4 | **Who registers the client?** | Pre-registration, CIMD, or DCR |

Each answer constrains the next. Start with the transport, then identity, then the downstream story.

<!-- 
SPEAKER NOTES:
This is the framework I want you to take home. Seven questions, answered in order. Question 1 determines if you even need transport auth. Question 2 determines your OAuth flow. Question 3 tells you if you need token exchange. Question 4 is your client registration strategy. Let's continue to the next slide.
-->

---

# Mental Model: Auth Checklist (2/2)

| # | Question | Drives |
|---|----------|--------|
| 5 | **Who approves access?** | Admin consent, user consent, or pre-authorized |
| 6 | **Will agents call this server?** | Agent identity, app roles, dual token handling |
| 7 | **How will you audit it?** | Logging strategy, correlation IDs, SIEM integration |

> Answer all seven in order. By question 7, your architecture is defined.

<!-- 
SPEAKER NOTES:
Question 5 is your consent model. Question 6 is forward-looking  - are agents going to call this server, and do you need to handle both human and agent tokens? Question 7 is auditability  - you need to plan this up front, not bolt it on later. Answer these in sequence and your architecture falls out naturally.
-->

---

# Key Takeaways

1. **Two layers**  - transport auth and downstream auth are separate concerns. Solve them independently.
2. **Choose auth model first**  - stdio or remote? Delegated or app-only? This drives everything.
3. **The MCP auth spec is standard OAuth**  - PRM, ASM/OIDC discovery, PKCE. Any compliant IdP can participate.
4. **Client registration is the friction point**  - pre-registration is universal; CIMD and DCR support varies.
5. **Never forward tokens**  - always exchange for audience-bound tokens when calling downstream APIs.
6. **Agent identity is the next frontier**  - agents need their own identities, not shared app credentials.
7. **Use the seven-question checklist**  - answer them in order and your architecture defines itself.

<!-- 
SPEAKER NOTES:
Seven takeaways. Two auth layers  - understand them independently. Choose your auth model before you write code. The MCP auth spec is built on standard OAuth  - no proprietary magic. Client registration is where identity providers differ  - know your options. Never forward tokens. Start thinking about agent identity as a first-class concept. And use the seven-question checklist before every MCP server you build. Thank you. I'll take questions.
-->

---

# Resources

| Resource | URL |
|----------|-----|
| **MCP Specification (latest)** | `modelcontextprotocol.io/specification` |
| **MCP Auth Spec** | `modelcontextprotocol.io/specification/latest/basic/authorization` |
| **SEP-991 (CIMD)** | `modelcontextprotocol.io/seps/991-enable-url-based-client-registration-using-oauth-c.md` |
| **RFC 9728 (PRM)** | `datatracker.ietf.org/doc/rfc9728` |
| **RFC 8414 (ASM)** | `datatracker.ietf.org/doc/rfc8414` |
| **RFC 8707 (Resource Indicators)** | `datatracker.ietf.org/doc/rfc8707` |
| **RFC 7591 (DCR)** | `datatracker.ietf.org/doc/rfc7591` |
| **OAuth 2.0 Token Exchange** | `datatracker.ietf.org/doc/rfc8693` |

<!-- 
SPEAKER NOTES:
All the specs we discussed. The MCP specification site is the canonical source. The RFCs are the underlying standards. These are all open standards  - vendor-neutral, freely available.
-->

---

<!-- _class: lead -->

# Let's Stay Connected

![w:120](assets/microsoft-logo.png)

**Merill Fernando**
<span class="author-info">Principal Product Manager, Entra, Microsoft</span>

**LinkedIn**  - linkedin.com/in/merill
**Entra Newsletter**  - **entra.news** (weekly, free)

<!-- 
SPEAKER NOTES:
Thank you for attending. If you found this useful, I'd love to connect. Find me on LinkedIn. And if you work with identity, I publish a weekly newsletter at entra.news covering everything happening in the Entra ecosystem  - new features, breaking changes, deep dives. It's free, and it's the fastest way to stay current. Thanks again.
-->
