/**
 * server.ts — MCP server entry point
 *
 * Express app with Streamable HTTP transport, EasyAuth identity context,
 * and session management. Designed for Azure App Service with EasyAuth v2 + PRM.
 *
 * NOTE: This server contains ZERO auth code. EasyAuth handles all token
 * validation before requests reach this code. We only read the identity
 * headers that EasyAuth injects after successful validation.
 */

import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import express, { Request, Response, NextFunction } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { registerTools } from "./tools.js";

// ---------------------------------------------------------------------------
// EasyAuth Identity Context
// ---------------------------------------------------------------------------

/**
 * Identity information extracted from EasyAuth v2 headers.
 * EasyAuth injects these headers after validating the Bearer token from Entra ID.
 *
 * For delegated tokens (user signed in via VS Code):
 *   - name: user's display name
 *   - id:   user's object ID in Entra
 *   - idp:  "aad" (Azure Active Directory)
 *
 * For app-only tokens (agent identity / client_credentials):
 *   - name: the application/service principal name
 *   - id:   the service principal's object ID
 *   - idp:  "aad"
 */
export interface CallerIdentity {
  /** Display name from X-MS-CLIENT-PRINCIPAL-NAME */
  name: string;
  /** Object ID from X-MS-CLIENT-PRINCIPAL-ID */
  id: string;
  /** Identity provider from X-MS-CLIENT-PRINCIPAL-IDP (e.g., "aad") */
  idp: string;
  /** Raw claims from X-MS-CLIENT-PRINCIPAL (base64 JSON), if present */
  claims: Record<string, unknown> | null;
  /** Whether this is a delegated (user) or app-only (agent) token */
  tokenType: "delegated" | "app-only" | "unknown";
}

/**
 * AsyncLocalStorage allows tool handlers to access the caller's identity
 * without threading it through every function call. The identity is set
 * per-request in Express middleware and read in tool handlers.
 */
export const identityStore = new AsyncLocalStorage<CallerIdentity>();

/**
 * Express middleware: extracts EasyAuth identity headers and stores them
 * in AsyncLocalStorage for downstream tool handlers to read.
 */
function easyAuthIdentityMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const name = req.headers["x-ms-client-principal-name"] as string || "anonymous";
  const id = req.headers["x-ms-client-principal-id"] as string || "";
  const idp = req.headers["x-ms-client-principal-idp"] as string || "";

  // Parse the full claims from X-MS-CLIENT-PRINCIPAL (base64-encoded JSON)
  let claims: Record<string, unknown> | null = null;
  let tokenType: CallerIdentity["tokenType"] = "unknown";

  const principalHeader = req.headers["x-ms-client-principal"] as string;
  if (principalHeader) {
    try {
      const decoded = Buffer.from(principalHeader, "base64").toString("utf-8");
      claims = JSON.parse(decoded);

      // Determine token type from claims:
      // - Delegated tokens have "scp" (scope) claim
      // - App-only tokens have "roles" claim but no "scp"
      if (claims) {
        const claimsList = (claims as { claims?: Array<{ typ: string }> }).claims;
        if (Array.isArray(claimsList)) {
          const hasScp = claimsList.some((c) => c.typ === "http://schemas.microsoft.com/identity/claims/scope" || c.typ === "scp");
          const hasRoles = claimsList.some((c) => c.typ === "roles");
          tokenType = hasScp ? "delegated" : hasRoles ? "app-only" : "unknown";
        }
      }
    } catch {
      // If parsing fails, claims stays null — non-fatal
    }
  }

  const identity: CallerIdentity = { name, id, idp, claims, tokenType };

  // Run the rest of the request within the AsyncLocalStorage context
  identityStore.run(identity, () => next());
}

// ---------------------------------------------------------------------------
// Express App + MCP Transport
// ---------------------------------------------------------------------------

const app = express();
app.use(express.json());

// Apply EasyAuth identity extraction to all /mcp routes
app.use("/mcp", easyAuthIdentityMiddleware);

// Session management: maps session IDs to transports
const transports: Record<string, StreamableHTTPServerTransport> = {};

/**
 * Creates a fresh McpServer instance with all tools registered.
 * Each session gets its own server instance.
 */
function createServer(): McpServer {
  const server = new McpServer({
    name: "contoso-directory",
    version: "1.0.0",
  });
  registerTools(server);
  return server;
}

// --- MCP POST handler (requests + notifications from client) ---
app.post("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  try {
    if (sessionId && transports[sessionId]) {
      // Existing session — route to the stored transport
      await transports[sessionId].handleRequest(req, res, req.body);
    } else if (!sessionId && isInitializeRequest(req.body)) {
      // New session — create transport, connect server, handle request
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports[id] = transport;
        },
      });

      transport.onclose = () => {
        const id = transport.sessionId;
        if (id && transports[id]) {
          delete transports[id];
        }
      };

      const server = createServer();
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } else {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Bad Request: no valid session ID" },
        id: null,
      });
    }
  } catch (error) {
    console.error("Error handling MCP POST:", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

// --- MCP GET handler (SSE stream for server-initiated notifications) ---
app.get("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.headers["mcp-session-id"] as string;
  if (!sessionId || !transports[sessionId]) {
    res.status(400).json({ error: "Invalid or missing session ID" });
    return;
  }
  await transports[sessionId].handleRequest(req, res);
});

// --- MCP DELETE handler (session termination) ---
app.delete("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.headers["mcp-session-id"] as string;
  if (!sessionId || !transports[sessionId]) {
    res.status(400).json({ error: "Invalid or missing session ID" });
    return;
  }
  await transports[sessionId].handleRequest(req, res);
});

// --- Health check (useful for App Service health probes) ---
app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    server: "contoso-directory",
    version: "1.0.0",
    activeSessions: Object.keys(transports).length,
    tools: ["search_employees", "get_employee", "whoami"],
  });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
  console.log(`Contoso Directory MCP server listening on port ${PORT}`);
  console.log(`  MCP endpoint:  http://localhost:${PORT}/mcp`);
  console.log(`  Health check:  http://localhost:${PORT}/health`);
});

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("Shutting down...");
  for (const sessionId of Object.keys(transports)) {
    try {
      await transports[sessionId].close();
      delete transports[sessionId];
    } catch (error) {
      console.error(`Error closing session ${sessionId}:`, error);
    }
  }
  process.exit(0);
});
