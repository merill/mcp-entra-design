# 0. Introduction: MCP and Enterprise Identity

## What is MCP?

The **Model Context Protocol (MCP)** is an open protocol (originated at Anthropic, now under Linux Foundation governance) that standardizes how AI agents and LLM-powered applications connect to external tools, data sources, and services. Think of it as "USB-C for AI" — a universal interface between agents and the world.

MCP defines three primitives:
- **Tools**: Functions the agent can invoke (e.g., "search emails", "create ticket", "query database")
- **Resources**: Data the agent can read (e.g., file contents, database records)
- **Prompts**: Reusable prompt templates the server provides

The protocol uses **JSON-RPC 2.0** over two transport types:
- **stdio**: Local process communication (stdin/stdout)
- **Streamable HTTP**: Remote server communication over HTTP with optional SSE

## Why Enterprise Identity Matters

MCP was born in the developer tools world — Claude Desktop, VS Code, Cursor — where a single user runs tools locally. In that world, identity is simple: the tool inherits the user's local credentials and environment variables.

Enterprise changes everything:

| Concern | Developer Tool World | Enterprise World |
|---------|---------------------|------------------|
| **Who is calling?** | The person at the keyboard | Could be a user, an agent, another agent, a scheduled job |
| **What can they access?** | Whatever the user has locally | Must be scoped by role, tenant, data residency |
| **Who approved this?** | The user installed it | IT admin must approve, conditional access applies |
| **Can we audit it?** | Log files maybe | Must be in SIEM, correlatable, compliant |
| **What if something goes wrong?** | User notices | Could affect thousands of users silently |

The fundamental tension: **MCP was designed for simplicity. Enterprises demand governance.** This talk is about how to bridge that gap using Microsoft Entra ID — the identity platform that already governs access for 1.5 billion+ users.

## Session Goals

By the end of this session, attendees will understand:

1. **How MCP authentication works** — the protocol-level spec, the RFCs involved, and how it evolved
2. **Where Entra fits (and doesn't)** — what Entra supports natively, what it doesn't (CIMD, DCR), and why
3. **Three patterns for building MCP servers with Entra** — Graph MCP Server (Microsoft-hosted), EasyAuth + PRM (your own), APIM gateway (zero-code)
4. **Entra Agent ID** — the new `ServiceIdentity` principal type purpose-built for AI agents
5. **Which Azure platform to use** — Functions vs App Service vs APIM vs Container Apps, with agent platform integration (Foundry, Copilot Studio, Agent 365)
6. **How to audit and scale** — Graph activity logs, Sentinel, multi-tenant patterns, token caching
7. **What to watch out for** — 36 documented pitfalls from real deployments

## Target Audience

This talk targets a **mixed technical audience**:

- **Architects** will get: design patterns, platform comparison matrices, governance models, and the "why" behind Entra's approach
- **Developers** will get: code samples (TypeScript/Node.js), configuration walkthroughs, the FastAPI PR breakdown, and a live demo

## Key Terminology

| Term | Definition |
|------|-----------|
| **MCP Server** | A service that exposes tools/resources/prompts over the MCP protocol |
| **MCP Client** | An application (VS Code, AI agent, Copilot Studio) that connects to MCP servers |
| **PRM** | Protected Resource Metadata (RFC 9728) — how MCP servers advertise their auth requirements |
| **ASM** | Authorization Server Metadata (RFC 8414) — how auth servers advertise their endpoints |
| **DCR** | Dynamic Client Registration (RFC 7591) — auto-registering OAuth clients at runtime (Entra doesn't support this) |
| **CIMD** | Client ID Metadata Documents (SEP-991) — URL-based client registration (Entra doesn't support this) |
| **EasyAuth** | Azure App Service/Functions built-in authentication middleware |
| **Entra Agent ID** | The identity system for AI agents in Microsoft Entra — `ServiceIdentity` principal type |
| **OBO** | On-Behalf-Of flow — exchanging one token for another scoped to a different resource |
