# 1. stdio vs Remote MCP Servers

## Two Transport Types

MCP supports two fundamentally different transports. The choice of transport determines whether authentication is even a concern.

```
                   MCP Transport Types
                   
    stdio (local)                 Streamable HTTP (remote)
    ┌──────────────┐              ┌──────────────────────┐
    │ Agent Process │──stdin/out──▶│ Tool Process         │
    │ (VS Code)     │              │ (local binary)       │
    └──────────────┘              └──────────────────────┘
    Auth: NOT NEEDED              
    Identity: inherited           
    Network: none                 
                                  
    ┌──────────────┐    HTTPS     ┌──────────────────────┐
    │ Agent Process │────────────▶│ Remote MCP Server    │
    │ (VS Code)     │   + Bearer   │ (App Service, etc.)  │
    └──────────────┘    Token     └──────────────────────┘
                                  Auth: REQUIRED (OAuth 2.1)
                                  Identity: token-based
                                  Network: internet/intranet
```

## stdio: Why Auth Isn't an Issue

**stdio MCP servers** are local processes spawned by the MCP client. They communicate via stdin/stdout pipes — no network involved.

### How It Works

1. The MCP client (e.g., VS Code) spawns the MCP server as a child process
2. Communication happens over stdin (client -> server) and stdout (server -> client)
3. The server process inherits the user's environment variables, file system access, and local credentials

### Why Auth Isn't Needed

- **Same machine, same user**: The server runs as the same OS user as the client. No identity boundary to cross.
- **No network exposure**: stdin/stdout pipes are not accessible from the network. No eavesdropping, no impersonation.
- **Credentials via environment**: Servers that need API keys (e.g., a GitHub MCP server) get them from environment variables. The user sets `GITHUB_TOKEN` in their shell; the server reads it.

### Configuration Example (VS Code `settings.json`)

```json
{
  "mcp": {
    "servers": {
      "github": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-github"],
        "env": {
          "GITHUB_TOKEN": "ghp_xxxxxxxxxxxx"
        }
      }
    }
  }
}
```

### Limitations

| Limitation | Impact |
|-----------|--------|
| **Desktop-only** | Can't use from cloud-hosted agents (Foundry, Copilot Studio) |
| **Single user** | No multi-user access, no shared deployments |
| **No governance** | IT has no visibility or control over what tools are installed |
| **No audit trail** | No centralized logging of tool invocations |
| **Credential sprawl** | Each developer manages their own API keys in env vars |

### When stdio Is Fine

- Developer productivity tools (GitHub, filesystem, database query tools)
- Local development and prototyping
- Single-user, single-machine scenarios
- Tools that only access resources the user already has direct access to

## Remote MCP: Why Auth Is Essential

**Remote MCP servers** (Streamable HTTP transport) are network-accessible services. They serve multiple users, expose organizational data, and are reachable from the internet.

### The Authentication Problem

Without auth, a remote MCP server is an open API endpoint. Anyone who discovers the URL can:
- Invoke any tool the server exposes
- Access any data the server can reach
- Impersonate any user
- Leave no audit trail

### What MCP Requires (2025-06-18 spec)

The spec mandates a full OAuth 2.1 flow for remote servers:

1. **Protected Resource Metadata** (RFC 9728) — server MUST advertise its auth requirements
2. **Authorization Server Metadata** (RFC 8414) — auth server MUST advertise its endpoints
3. **Resource Indicators** (RFC 8707) — clients MUST bind tokens to the specific MCP server
4. **PKCE** — clients MUST use Proof Key for Code Exchange
5. **Bearer tokens** — MUST be sent in every HTTP request's `Authorization` header

### Configuration Example (VS Code remote MCP server)

```json
{
  "mcp": {
    "servers": {
      "enterprise-graph": {
        "type": "remote",
        "url": "https://mcp.svc.cloud.microsoft/enterprise",
        "transport": "streamable-http"
      }
    }
  }
}
```

No credentials in the config — the auth flow is handled interactively via the MCP client's OAuth implementation.

## The Transition: Why Enterprises Care

The industry is moving from stdio to remote:

```
2024: Most MCP servers are stdio (local dev tools)
      └── Auth model: env vars, "works on my machine"

2025: Remote MCP servers emerging (enterprise scenarios)  
      └── Auth model: OAuth 2.1, token-based, admin-governed

2026: Multi-agent architectures calling remote MCP servers
      └── Auth model: Agent identities, consent chains, audit trails
```

**This talk focuses almost entirely on remote MCP servers** — that's where the interesting (and hard) identity problems live. We'll reference stdio only to explain why the developer experience was so simple and what changes when you go remote.

## Key Takeaway for Architects

> **stdio is a single-player game. Remote MCP is multiplayer.**
> The moment your MCP server goes on the network, you need identity, consent, authorization, and audit. That's where Entra comes in.
