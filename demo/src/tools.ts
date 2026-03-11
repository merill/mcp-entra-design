/**
 * tools.ts — MCP tool definitions for the Contoso Directory server
 *
 * This is the "slide-worthy" file: pure business logic, zero auth code.
 * EasyAuth handles all authentication before requests reach these tools.
 * The caller's identity is available via AsyncLocalStorage (set in server.ts).
 *
 * Tools:
 *   1. search_employees — Search by name or department
 *   2. get_employee     — Get details for a specific employee
 *   3. whoami           — Show the caller's identity from the Entra ID token
 */

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { identityStore, CallerIdentity } from "./server.js";

// ---------------------------------------------------------------------------
// Mock Data
// In production, this would be a database, Microsoft Graph, or any data source.
// ---------------------------------------------------------------------------

interface Employee {
  id: string;
  name: string;
  role: string;
  department: string;
  email: string;
  location: string;
}

const employees: Employee[] = [
  {
    id: "1",
    name: "Alice Chen",
    role: "Engineering Lead",
    department: "Platform",
    email: "alice@contoso.com",
    location: "Redmond",
  },
  {
    id: "2",
    name: "Bob Martinez",
    role: "Security Architect",
    department: "Identity",
    email: "bob@contoso.com",
    location: "Redmond",
  },
  {
    id: "3",
    name: "Carol Okafor",
    role: "Product Manager",
    department: "AI Agents",
    email: "carol@contoso.com",
    location: "San Francisco",
  },
  {
    id: "4",
    name: "Dave Kim",
    role: "Site Reliability Engineer",
    department: "Platform",
    email: "dave@contoso.com",
    location: "Dublin",
  },
  {
    id: "5",
    name: "Eva Johansson",
    role: "Compliance Officer",
    department: "Governance",
    email: "eva@contoso.com",
    location: "Stockholm",
  },
];

// ---------------------------------------------------------------------------
// Helper: get current caller identity from AsyncLocalStorage
// ---------------------------------------------------------------------------

function getCaller(): CallerIdentity {
  return (
    identityStore.getStore() ?? {
      name: "anonymous",
      id: "",
      idp: "",
      claims: null,
      tokenType: "unknown" as const,
    }
  );
}

// ---------------------------------------------------------------------------
// Tool Registration
// ---------------------------------------------------------------------------

export function registerTools(server: McpServer): void {
  // -----------------------------------------------------------------------
  // Tool 1: search_employees
  // -----------------------------------------------------------------------
  server.registerTool(
    "search_employees",
    {
      title: "Search Employees",
      description:
        "Search the Contoso company directory by name, department, role, or location",
      inputSchema: {
        query: z
          .string()
          .describe("Search term — matches against name, department, role, or location"),
      },
    },
    async ({ query }): Promise<CallToolResult> => {
      const caller = getCaller();
      const q = query.toLowerCase();

      const results = employees.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.department.toLowerCase().includes(q) ||
          e.role.toLowerCase().includes(q) ||
          e.location.toLowerCase().includes(q)
      );

      if (results.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No employees found matching "${query}".`,
            },
          ],
        };
      }

      // Format as a readable table
      const table = results
        .map(
          (e) =>
            `- **${e.name}** (${e.role})\n  Department: ${e.department} | Location: ${e.location} | ${e.email}`
        )
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Found ${results.length} employee(s) matching "${query}":\n\n${table}\n\n_Searched by: ${caller.name}_`,
          },
        ],
      };
    }
  );

  // -----------------------------------------------------------------------
  // Tool 2: get_employee
  // -----------------------------------------------------------------------
  server.registerTool(
    "get_employee",
    {
      title: "Get Employee Details",
      description: "Get full details for a specific employee by their ID",
      inputSchema: {
        id: z.string().describe("Employee ID (e.g., '1', '2', '3')"),
      },
    },
    async ({ id }): Promise<CallToolResult> => {
      const emp = employees.find((e) => e.id === id);

      if (!emp) {
        return {
          content: [
            {
              type: "text",
              text: `Employee with ID "${id}" not found. Valid IDs: ${employees.map((e) => e.id).join(", ")}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: [
              `**${emp.name}**`,
              `- Role: ${emp.role}`,
              `- Department: ${emp.department}`,
              `- Email: ${emp.email}`,
              `- Location: ${emp.location}`,
              `- Employee ID: ${emp.id}`,
            ].join("\n"),
          },
        ],
      };
    }
  );

  // -----------------------------------------------------------------------
  // Tool 3: whoami
  //
  // This is the key demo tool — it shows the audience that EasyAuth identity
  // headers flow through to tool handlers without any auth code in the app.
  // -----------------------------------------------------------------------
  server.registerTool(
    "whoami",
    {
      title: "Who Am I",
      description:
        "Shows who is calling this MCP server, based on the Entra ID token validated by EasyAuth",
      inputSchema: {},
    },
    async (): Promise<CallToolResult> => {
      const caller = getCaller();

      const lines = [
        "## Caller Identity (from EasyAuth headers)",
        "",
        `| Field | Value |`,
        `|-------|-------|`,
        `| **Name** | ${caller.name} |`,
        `| **Object ID** | ${caller.id || "(not set — running locally?)"} |`,
        `| **Identity Provider** | ${caller.idp || "(not set — running locally?)"} |`,
        `| **Token Type** | ${caller.tokenType} |`,
        "",
      ];

      if (caller.tokenType === "delegated") {
        lines.push(
          "This is a **delegated** token — a human user signed in (e.g., via VS Code).",
          "The `scp` claim contains the granted scopes (e.g., `user_impersonation`).",
          "The user's identity is in the token's `sub` / `oid` claims."
        );
      } else if (caller.tokenType === "app-only") {
        lines.push(
          "This is an **app-only** token — an agent or service is calling directly.",
          "The `roles` claim contains the granted app roles (e.g., `MCP.Access`).",
          "There is no user in the token chain — the agent acts under its own identity."
        );
      } else {
        lines.push(
          "Token type could not be determined.",
          "If running locally without EasyAuth, the identity headers won't be present.",
          "Deploy to Azure App Service with EasyAuth v2 to see real identity data."
        );
      }

      return {
        content: [{ type: "text", text: lines.join("\n") }],
      };
    }
  );
}
