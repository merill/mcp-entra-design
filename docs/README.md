# Building MCP on Entra: Design Choices for Enterprise Agents

**Presentation Knowledge Base** | 60-minute session | Mixed technical audience (architects + developers)

## Document Index

| # | File | Topic | Presentation Time |
|---|------|-------|-------------------|
| 0 | [00-introduction.md](00-introduction.md) | What is MCP, why enterprise identity matters | 5 min |
| 1 | [01-stdio-vs-remote.md](01-stdio-vs-remote.md) | stdio vs remote MCP servers, why auth isn't an issue locally | 5 min |
| 2 | [02-mcp-auth-spec.md](02-mcp-auth-spec.md) | MCP auth spec deep dive: PRM, ASM, CIMD, DCR, Resource Indicators, spec evolution (3 eras) | 10 min |
| 3 | [03-entra-no-dcr.md](03-entra-no-dcr.md) | Client registration: CIMD (SEP-991), DCR, and why Entra supports neither | 8 min |
| 4 | [04-entra-agent-id.md](04-entra-agent-id.md) | Entra Agent ID: ServiceIdentity principal, blueprint-instance model, lifecycle | — |
| 5 | [05-pattern-graph-mcp.md](05-pattern-graph-mcp.md) | Pattern 1: Microsoft Graph MCP Server — delegated-only, admin-provisioned | 8 min |
| 6 | [06-pattern-easyauth-prm.md](06-pattern-easyauth-prm.md) | Pattern 2: Build your own MCP server with EasyAuth + PRM | 8 min |
| 7 | [07-pattern-apim-gateway.md](07-pattern-apim-gateway.md) | Azure API Management: Enterprise front door for MCP | 5 min |
| 8 | [08-hosting-platforms.md](08-hosting-platforms.md) | Azure hosting platform comparison (APIM, Logic Apps, App Service, Functions, Container Apps) | — |
| 9 | [09-agent-platforms.md](09-agent-platforms.md) | Agent platform comparison (AI Foundry, Copilot Studio, Agent 365) | 6 min |
| 10 | [10-consent-patterns.md](10-consent-patterns.md) | Consent patterns: admin vs user, delegated vs app-only, preauthorization | — |
| 11 | [11-auditability.md](11-auditability.md) | Auditability: Graph activity logs, Sentinel, OpenTelemetry, Defender | — |
| 12 | [12-scalability.md](12-scalability.md) | Scalability: multi-tenant, multi-agent, token caching, session management | — |
| 13 | [13-interoperability.md](13-interoperability.md) | Interoperability: cross-platform, cross-vendor, custom clients | — |
| 14 | [14-pitfalls.md](14-pitfalls.md) | Common pitfalls — 36 categorized gotchas with fixes | 5 min |
| 15 | [15-auth-flow-walkthrough.md](15-auth-flow-walkthrough.md) | MCP auth flow step-by-step walkthrough | — |
| 16 | [16-demo-plan.md](16-demo-plan.md) | Demo plan, code sample outlines, architecture diagrams | 10 min |

Files marked with "—" in Presentation Time are woven into adjacent sections or serve as reference material.

## Key Identifiers

| Entity | Value |
|--------|-------|
| Graph MCP Server appId | `e8c77dc2-69b3-43f4-bc51-3213c9d915b4` |
| Graph MCP Server URL | `https://mcp.svc.cloud.microsoft/enterprise` |
| VS Code client appId | `aebc6443-996d-45c2-90f0-388ff96faa56` |
| Agent 365 app ID | `ea9ffc3e-8a23-4a7d-836d-234d7c7565c1` |

## Key Standards

| Standard | Name | MCP Role |
|----------|------|----------|
| RFC 9728 | OAuth 2.0 Protected Resource Metadata | **MUST** for MCP servers — discovery endpoint |
| RFC 8414 | OAuth 2.0 Authorization Server Metadata | **MUST** for auth servers — endpoint discovery |
| RFC 8707 | Resource Indicators for OAuth 2.0 | **MUST** for clients — audience binding |
| SEP-991 / IETF Draft | Client ID Metadata Documents (CIMD) | **SHOULD** for auth servers — URL-based client registration |
| RFC 7591 | Dynamic Client Registration (DCR) | **MAY** for auth servers — Entra doesn't support |

## Presentation Themes

From the session description — these cross-cutting concerns are addressed throughout:

1. **Identity** — Sections 4, 5, 10
2. **Consent** — Sections 10, 5, 6
3. **Authorization** — Sections 2, 3, 6, 7
4. **Scalable/auditable architectures** — Sections 11, 12, 8
5. **Interoperability** — Sections 13, 9
6. **Practical guidance** — Sections 6, 7, 15, 16
7. **Common pitfalls** — Section 14
8. **Q&A prep** — Addressed via pitfalls + interoperability gaps
