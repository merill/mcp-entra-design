# 14. Common Pitfalls

36 documented pitfalls organized by category, sourced from official docs, PR #19, MCP spec, and community issues.

---

## A. EasyAuth / App Service Authentication

### 1. EasyAuth v1 Doesn't Enforce Auth Properly

**What goes wrong**: Requests bypass authentication on MCP endpoints.
**Why**: EasyAuth v1 (`runtimeVersion: "~1"`) has a different auth pipeline that doesn't correctly intercept MCP transport requests.
**Fix**: Always use `runtimeVersion: "~2"`.
**Source**: PR #19

### 2. Missing PRM App Setting

**What goes wrong**: VS Code prompts you to authenticate against your App Service URL (e.g., `https://yourapp.azurewebsites.net/authorize`) instead of against Entra ID. 
**Why**: Without `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES`, App Service doesn't generate the Protected Resource Metadata document. The MCP client can't discover the real authorization server.
**Fix**: Set `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://<app-id>/user_impersonation`.
**Source**: App Service MCP + VS Code troubleshooting docs

### 3. App Restart Delay After PRM Configuration

**What goes wrong**: You set the PRM app setting correctly but auth still fails.
**Why**: App Service may take several minutes to propagate the new setting. The PRM endpoint won't respond correctly until restart completes.
**Fix**: Wait a few minutes. Verify by hitting `https://yourapp/.auth/login/aad` in a browser.
**Source**: App Service MCP + VS Code troubleshooting docs

### 4. VS Code Client ID Must Be Registered in TWO Places

**What goes wrong**: Auth fails with 401 after sign-in even though you added VS Code's client ID in one location.
**Why**: VS Code's appId (`aebc6443-996d-45c2-90f0-388ff96faa56`) must be in BOTH: (a) App Service Authentication "Allowed client applications" and (b) Entra app registration "Expose an API > Authorized client applications".
**Fix**: Add the client ID in both places.
**Source**: App Service MCP + VS Code troubleshooting docs

### 5. Default Auth Policy Blocks MCP Client Tokens

**What goes wrong**: After enabling Entra auth with App Service's auto-created registration, MCP clients get 401/403.
**Why**: The default authorization policy "only allows tokens obtained by the app itself." Tokens from MCP clients (different apps) are rejected.
**Fix**: Add MCP clients to the allowed applications list.
**Source**: App Service MCP docs (MCP server considerations)

### 6. Reusing an Existing App Registration

**What goes wrong**: Subtle token validation failures or security issues.
**Why**: The docs state: "The identity provider registration should be unique for the MCP server. Don't reuse an existing registration from another application component." Shared registrations cause audience/scope conflicts.
**Fix**: Create a dedicated app registration for the MCP server.
**Source**: App Service MCP docs

### 7. MCP Auth Is Server-Level, Not Tool-Level

**What goes wrong**: Developers assume EasyAuth restricts access to individual MCP tools. Instead, all tools are equally accessible once authenticated.
**Why**: "MCP server authorization defines access to the server, and it doesn't provide granular control to individual MCP tools." EasyAuth operates at the HTTP level, not MCP protocol level.
**Fix**: Implement tool-level authorization in your application code by inspecting claims from `X-MS-CLIENT-PRINCIPAL`.
**Source**: App Service MCP docs (important note)

---

## B. Service Principal & App Role Configuration

### 8. Missing Service Principal Creation

**What goes wrong**: App role assignments fail with "resource not found."
**Why**: An app registration does NOT automatically create a service principal. You must run `az ad sp create --id <client-id>` explicitly.
**Fix**: Create the service principal before attempting role assignments.
**Source**: PR #19

### 9. ServiceIdentity Can't Use preAuthorizedApplications

**What goes wrong**: Authorizing an agent identity via `preAuthorizedApplications` silently fails.
**Why**: `preAuthorizedApplications` only works for delegated (user-interactive) scenarios. Service identities must use app role assignments + `allowedClientApplications`.
**Fix**: Define an app role, assign it to the agent's SP, add appId to `allowedClientApplications`.
**Source**: PR #19

### 10. Consent Not Surfaced by Non-Interactive MCP Clients

**What goes wrong**: Users get stuck in auth loops or see cryptic errors.
**Why**: Some MCP clients (GitHub Copilot in VS Code) don't display consent prompts. If the app isn't preauthorized or admin-consented, the user never gets to consent.
**Fix**: Pre-authorize the client app OR grant admin consent. For dev/test, self-consent by visiting `<app-url>/.auth/login/aad`.
**Source**: App Service MCP docs (consent authoring)

---

## C. OIDC Discovery & Protocol Flow

### 11. Entra OIDC Discovery Path Ordering

**What goes wrong**: MCP client's first discovery attempt returns 404. Multiple retries needed.
**Why**: Entra doesn't host ASM at `/.well-known/oauth-authorization-server`. The fallback tries multiple OIDC paths before finding Entra's actual endpoint.
**Fix**: This is expected behavior. Seeing 404s in trace logs for first discovery attempts is normal, not a failure.
**Source**: Azure Functions MCP tutorial; PR #19

### 12. No Dynamic Client Registration (DCR) or CIMD in Entra

**What goes wrong**: MCP clients relying on DCR or CIMD (URL-based client IDs per SEP-991) fail.
**Why**: MCP spec says CIMD SHOULD and DCR MAY be supported. Entra implements neither.
**Fix**: Use a pre-registered client ID. Provide admin-created credentials. See [03-entra-no-dcr.md](03-entra-no-dcr.md).
**Source**: MCP spec (latest); SEP-991

---

## D. Azure Functions MCP Extension

### 13. `webhookAuthorizationLevel: Anonymous` Not Respected

**What goes wrong**: Setting to "Anonymous" in host.json should disable the function key requirement, but the MCP endpoint still returns 401 without `x-functions-key`.
**Why**: Known bug in MCP extension — host.json setting not propagated to webhook auth.
**Fix**: Include both `Authorization` header and `x-functions-key` header as workaround.
**Source**: [azure-functions-mcp-extension#138](https://github.com/Azure/azure-functions-mcp-extension/issues/138)

### 14. Missing Azurite for Local Development

**What goes wrong**: MCP extension server fails to start locally.
**Why**: Azure Functions requires a storage backend. Locally, Azurite must be running.
**Fix**: Install Azurite, set `AzureWebJobsStorage=UseDevelopmentStorage=true`.
**Source**: Azure Functions MCP tutorial

### 15. Self-Hosted Server Missing Feature Flag

**What goes wrong**: Self-hosted MCP server deploys but doesn't work.
**Why**: Requires `AzureWebJobsFeatureFlags=EnableMcpCustomHandlerPreview`.
**Fix**: Set the app setting before deployment.
**Source**: Azure Functions MCP tutorial

### 16. Python Self-Hosted Missing PYTHONPATH

**What goes wrong**: Python self-hosted server fails with import errors.
**Why**: Needs `PYTHONPATH=/home/site/wwwroot/.python_packages/lib/site-packages`.
**Fix**: Add the PYTHONPATH app setting.
**Source**: Azure Functions MCP tutorial

### 17. C# Self-Hosted Incorrect DLL Path

**What goes wrong**: Custom handler fails to start.
**Why**: The `arguments` in host.json must point to the correct compiled DLL.
**Fix**: Verify `arguments` matches your actual DLL output name.
**Source**: Azure Functions MCP tutorial

### 18. Wrong MCP Server Endpoint URL

**What goes wrong**: Client connects but receives 404 or no tools.
**Why**: Extension servers use `/runtime/webhooks/mcp`, self-hosted use `/mcp`. Wrong path fails silently.
**Fix**: Use correct path for your server type.
**Source**: Azure Functions MCP tutorial

---

## E. Gunicorn / FastAPI Deployment

### 19. Missing `lifespan: "on"` in Gunicorn Config

**What goes wrong**: MCP sessions break — session manager doesn't initialize.
**Why**: FastAPI uses lifespan events for MCP session manager. Without `lifespan: "on"` in gunicorn config, these don't fire.
**Fix**: Add `lifespan = "on"` to gunicorn config.
**Source**: PR #19

---

## F. Token Security

### 20. Forwarding the MCP Auth Token to Downstream APIs

**What goes wrong**: Security vulnerability — confused deputy attack.
**Why**: The MCP spec forbids this: "MCP servers MUST NOT pass through the token it received from the MCP client." The token's audience is the MCP server, not the downstream API.
**Fix**: Use OBO flow to obtain a separate token for the downstream resource.
**Source**: App Service MCP docs (caution box); MCP spec

### 21. Missing Audience Validation

**What goes wrong**: MCP server accepts tokens issued for a different resource.
**Why**: Without audience validation, any valid Entra token works. The spec requires: "MCP servers MUST validate that access tokens were issued specifically for them."
**Fix**: Validate the `aud` claim matches your app's ID URI.
**Source**: MCP spec

### 22. Missing Resource Parameter in OAuth Requests

**What goes wrong**: Tokens issued without audience binding — usable at any resource server.
**Why**: MCP spec mandates: "MCP clients MUST include the `resource` parameter in authorization and token requests."
**Fix**: Include `resource=<canonical-MCP-server-URI>` in auth/token requests.
**Source**: MCP spec

---

## G. APIM Gateway

### 23. Subscription Key in Plaintext Config

**What goes wrong**: `Ocp-Apim-Subscription-Key` hardcoded in `mcp.json`, leaked in version control.
**Fix**: Use VS Code `promptString` inputs with `"password": true`.
**Source**: APIM MCP docs

### 24. JWT Validation Policy Misconfiguration

**What goes wrong**: `validate-azure-ad-token` rejects valid tokens or accepts wrong clients.
**Fix**: Double-check `tenant-id` and `client-application-ids`.
**Source**: APIM MCP docs

### 25. Authorization Header Not Forwarded to Backend

**What goes wrong**: APIM validates token but backend MCP server never sees it — double 401.
**Fix**: Use `set-header` outbound policy to forward `Authorization`, or use credential manager for backend token.
**Source**: APIM MCP docs

---

## H. Graph MCP Server

### 26. Missing Service Principal Provisioning

**What goes wrong**: `Grant-EntraBetaMCPServerPermission` fails, MCP server not found in tenant.
**Why**: The MCP Server SP must be provisioned once per tenant.
**Fix**: Run `Grant-EntraBetaMCPServerPermission -ApplicationName VisualStudioCode` with admin role.
**Source**: Graph MCP Server get-started docs

### 27. Trying App-Only With Graph MCP Server

**What goes wrong**: Permission denied in daemon/agent scenarios.
**Why**: "The MCP Server supports only delegated permissions. App-only permissions or app-only workflows aren't supported."
**Fix**: Use Graph MCP Server only with signed-in users. For app-only, call Graph API directly.
**Source**: Graph MCP Server docs

### 28. Incorrect MCP Scope Names

**What goes wrong**: Permission grant fails or tools don't work.
**Why**: Scopes follow `MCP.{graph-scope}` pattern. Using `User.Read.All` instead of `MCP.User.Read.All` doesn't work.
**Fix**: Always prefix with `MCP.`.
**Source**: Graph MCP Server docs

---

## I. MCP Auth Spec Requirements

### 29. Auth Not Included in Every Request

**What goes wrong**: First request works, subsequent requests return 401.
**Why**: "Authorization MUST be included in every HTTP request from client to server, even if they are part of the same logical session."
**Fix**: Send `Authorization: Bearer` on every request, not just the first.
**Source**: MCP spec

### 30. Access Tokens in URI Query String

**What goes wrong**: Token leaked in logs, browser history, referrer headers.
**Why**: "Access tokens MUST NOT be included in the URI query string."
**Fix**: Always use the `Authorization` header.
**Source**: MCP spec

### 31. Missing PKCE

**What goes wrong**: Authorization code interception possible.
**Why**: "MCP clients MUST implement PKCE."
**Fix**: Always use `code_challenge` + `code_verifier`.
**Source**: MCP spec

### 32. PRM Treated as Optional

**What goes wrong**: MCP client can't discover auth server.
**Why**: PRM is MUST, not SHOULD. The server MUST serve `/.well-known/oauth-protected-resource` and include `resource_metadata` in WWW-Authenticate header on 401.
**Fix**: Ensure PRM is configured (on App Service: `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES`).
**Source**: MCP spec

### 33. Scope Accumulation Infinite Loop

**What goes wrong**: Client receives 403 with per-operation scopes, re-authorizes with only those scopes, loses previously granted scopes, gets 403 again. Infinite loop.
**Why**: Conflict between MCP spec's scope reporting in 403 and RFC 6750 Section 3.1. Stateless servers can't know client's current scope set.
**Fix**: Client-side: accumulate scopes (union of old + new). Server-side: report only needed scopes for current operation.
**Source**: [modelcontextprotocol/modelcontextprotocol#2349](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/2349)

---

## J. Session Management & Deployment

### 34. Session Affinity Not Configured

**What goes wrong**: Random 404 or "session not found" errors at scale.
**Why**: Stateful MCP servers with in-process session state need sticky sessions. Load balancer routes to wrong instance.
**Fix**: Enable ARR affinity in App Service, or externalize session state to Redis.
**Source**: [modelcontextprotocol/modelcontextprotocol#2064](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/2064)

### 35. Scope Value Mismatch

**What goes wrong**: PRM is configured but auth still fails.
**Why**: `WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES` value doesn't exactly match the scope URI in the app registration. A typo or wrong app ID breaks it.
**Fix**: Copy the scope value character-for-character from "Expose an API > Scopes".
**Source**: App Service MCP + VS Code troubleshooting docs

### 36. Token Store Not Enabled

**What goes wrong**: Token refresh fails. Users must re-authenticate frequently.
**Why**: App Service token store must be enabled for token refresh. Without it, expired tokens can't be refreshed.
**Fix**: Enable "Token store" in App Service auth settings.
**Source**: Azure Functions MCP tutorial

---

## Severity Ranking

| Severity | Pitfall Numbers | Impact |
|----------|----------------|--------|
| **Critical** (security) | 20, 21, 22, 30 | Token leakage or unauthorized access |
| **High** (auth fails) | 1, 2, 4, 5, 9, 12, 26, 32 | Auth completely broken |
| **Medium** (partial failure) | 3, 7, 8, 10, 11, 13, 18, 19, 29, 33, 34, 35, 36 | Specific scenarios fail |
| **Low** (dev experience) | 6, 14, 15, 16, 17, 23, 24, 25, 27, 28, 31 | Friction during development |
