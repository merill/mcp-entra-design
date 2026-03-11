# 3. Client Registration: CIMD, DCR, and Entra

## The Gap

The MCP auth spec defines three ways an MCP client can register with an authorization server:

1. **Pre-registered client ID** — admin creates an app registration ahead of time
2. **CIMD (Client ID Metadata Documents)** — client publishes a metadata URL; auth server fetches it (**SHOULD** — SEP-991, post-June 2025)
3. **DCR (Dynamic Client Registration)** — client POSTs to a registration endpoint at runtime (**MAY** — RFC 7591, downgraded from SHOULD)

Entra ID supports only option 1. It does not support CIMD or DCR. This isn't an oversight — it's a deliberate architectural decision rooted in how enterprise identity works.

## The Three Registration Methods

### Pre-Registered Client ID (Entra's Model)

An admin creates an app registration in Entra admin center (or via Graph API/Terraform/Bicep). The resulting `client_id` is configured into the MCP client at deployment time.

- Full admin visibility and control
- Conditional Access policies apply immediately
- Credential lifecycle managed by the organization
- Works today, no spec changes needed

### CIMD: Client ID Metadata Documents (SEP-991)

Introduced by [SEP-991](https://modelcontextprotocol.io/seps/991-enable-url-based-client-registration-using-oauth-c.md) (Final, 2025-07-07), based on `draft-ietf-oauth-client-id-metadata-document-00`.

**How it works**: The MCP client's `client_id` is an HTTPS URL (e.g., `https://app.example.com/oauth/client-metadata.json`). When the auth server receives this URL-shaped client_id, it fetches the document:

```http
GET /oauth/client-metadata.json HTTP/1.1
Host: app.example.com
```

```json
{
  "client_id": "https://app.example.com/oauth/client-metadata.json",
  "client_name": "My AI Agent",
  "redirect_uris": ["http://localhost:3000/callback"],
  "grant_types": ["authorization_code"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

The auth server uses this metadata to validate the authorization request — checking redirect URIs match, grant types are acceptable, etc.

**Auth server advertises support**: `"client_id_metadata_document_supported": true` in its OAuth AS metadata.

**Client registration priority** (per latest spec): pre-registered > CIMD > DCR > user prompt.

### DCR: Dynamic Client Registration (RFC 7591)

With DCR, any MCP client calls a registration endpoint at runtime:

```http
POST /connect/register HTTP/1.1
Content-Type: application/json

{
  "client_name": "My AI Agent",
  "redirect_uris": ["http://localhost:3000/callback"],
  "grant_types": ["authorization_code"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

The auth server responds with a new `client_id` and optionally a `client_secret`. No human approval. No admin review. No conditional access evaluation.

**Key difference**: CIMD is *declarative* (client publishes, server fetches), DCR is *imperative* (client POSTs, server creates). But both bypass the admin-governed registration model that enterprises rely on.

## CIMD-Specific Risks (from SEP-991)

SEP-991 itself documents several risks that are particularly problematic for enterprise authorization servers:

### 1. Localhost URL Impersonation

CIMD allows `http://localhost:*` redirect URIs without TLS. Any local process could impersonate the client during the redirect. In a corporate environment with multiple agents running on developer workstations, this creates a token interception vector.

### 2. Server-Side Request Forgery (SSRF)

When the auth server fetches the client metadata URL, it becomes an HTTP client. An attacker could submit a `client_id` of `https://internal-service.corp.net/metadata.json` to probe internal networks. Entra ID endpoints serve billions of requests — adding outbound HTTP fetches to the auth flow would create a massive SSRF surface.

### 3. DDoS Amplification

A malicious actor could set `client_id` to point at a victim's URL. Every auth request triggers a fetch to that URL, turning the auth server into a DDoS amplifier.

### 4. Spec Maturity

CIMD is based on `draft-ietf-oauth-client-id-metadata-document-00` — still an IETF Internet-Draft, not a ratified RFC. Enterprise identity providers typically wait for RFC status before implementation.

### 5. No Attestation or Trust Chain

The metadata document is self-asserted. There's no PKI, no publisher verification, no signature. Unlike Entra's verified publisher program (which provides `verifiedPublisher` metadata on app registrations), CIMD provides no way to establish trust in the client's identity claims.

## Why Entra Says No to Both: Enterprise Justifications

The following justifications apply to both CIMD and DCR. Where a justification is specific to one mechanism, it's noted.

### 1. Tenant-Scoped Governance

Every app registration in Entra is scoped to a tenant. An admin can see every registered app, who created it, what permissions it has, and when it was last used.

DCR would allow **uncontrolled app proliferation**. CIMD, while not creating server-side registrations, would still allow unknown clients to present themselves with no prior admin vetting. Any agent, anywhere, could register itself (DCR) or self-declare its identity (CIMD). IT would lose visibility into what's connecting to organizational resources.

> **Enterprise reality**: In most tenants, app registration is restricted to admins or specific roles. Users cannot self-register apps. DCR would bypass this control entirely.

### 2. Conditional Access Incompatibility

Entra Conditional Access policies evaluate app registrations at authentication time:
- Is this app from a compliant device?
- Does this app require MFA?
- Is this app blocked for certain user groups?
- Does this app's risk score trigger step-up auth?

A dynamically registered client (DCR) has no pre-existing policy bindings. A CIMD client has no server-side registration at all — Conditional Access has no app object to evaluate against. In both cases, the first authentication attempt encounters a brand new, unknown entity.

### 3. Admin Consent Model

Many enterprise permissions require admin consent:
- Any permission classified as "admin consent required" (most write permissions)
- Permissions to organizational data (calendar, mail, files)
- Permissions that affect other users

DCR creates apps that have no admin-consented permissions. CIMD doesn't even create apps — it relies on the auth server accepting a self-declared metadata document. Neither model provides a path for the admin consent workflow that enterprise tenants require.

### 4. Credential Lifecycle Management

DCR-created client credentials have no organizational lifecycle:
- No rotation policies
- No certificate-based authentication
- No federated credential support (managed identity, workload identity federation)
- No integration with Entra's credential monitoring and alerting

Entra app registrations support all of these, and many enterprises mandate them.

### 5. Audit and Compliance

Every Entra app registration has:
- A creation timestamp and creator identity
- A modification history
- Sign-in logs tied to the app's service principal
- Risk assessments (risky service principals)

DCR-created apps would lack this provenance. CIMD clients are even harder to audit — they leave no server-side registration at all, only transient metadata fetched from an external URL that could change at any time. In regulated industries (finance, healthcare, government), both are non-starters.

### 6. Security Posture

From a threat modeling perspective, both DCR and CIMD expand the attack surface:

**DCR-specific risks**:
- Malicious agents could register apps to harvest tokens
- Compromised MCP clients could spawn new app registrations to persist access
- App registration quotas could be exhausted (denial of service)

**CIMD-specific risks**:
- SSRF — auth server fetches attacker-controlled URLs (see CIMD risks section above)
- DDoS amplification — auth server used as a fetch proxy
- Localhost impersonation — no TLS on localhost redirect URIs
- Metadata mutability — client can change its metadata document after authorization

Entra already has guardrails for app registration abuse. Both DCR and CIMD would require building new guardrails from scratch.

## How Entra Bridges the Gap

Instead of DCR, Entra provides enterprise-grade alternatives:

### Pre-Registered Well-Known Clients

Microsoft pre-registers common MCP clients:
- **VS Code**: `aebc6443-996d-45c2-90f0-388ff96faa56`
- These are added to `preAuthorizedApplications` or `allowedClientApplications`

### Admin-Provisioned Permissions

The Graph MCP Server uses PowerShell provisioning:

```powershell
# One-time tenant setup by an admin
Grant-EntraBetaMCPServerPermission -ApplicationName VisualStudioCode
```

This creates the trust relationship under admin control.

### EasyAuth + PRM

Azure App Service/Functions serve PRM automatically, pointing clients to Entra's OIDC discovery. No DCR needed — clients come pre-configured with client IDs.

### Custom Client Registration (Manual)

For custom MCP clients, the pattern is:
1. Admin registers an app in Entra admin center
2. Admin configures redirect URIs, permissions, and credential type
3. Admin adds the app to `allowedClientApplications` on the MCP server
4. Client is configured with the resulting client ID

This is more work than CIMD or DCR but provides full governance.

## Comparison Matrix

| Aspect | Pre-Registered | CIMD (SEP-991) | DCR (RFC 7591) |
|--------|---------------|----------------|----------------|
| **Spec requirement** | Always valid | SHOULD | MAY |
| **Admin visibility** | Full | None — external URL | Partial — server-side record |
| **Conditional Access** | Immediate | N/A — no app object | Requires post-creation policy |
| **Credential management** | Entra-managed | N/A — public client | Server-issued secret |
| **Audit trail** | Complete | None | Partial |
| **Trust attestation** | Verified publisher | Self-asserted | Self-asserted |
| **SSRF risk** | None | Auth server fetches URLs | None |
| **Entra support** | Yes | No | No |

## The Pragmatic View

**CIMD and DCR solve a real problem**: MCP clients shouldn't need manual configuration to connect to servers. The developer experience suffers without dynamic registration.

**But enterprises have a different problem**: uncontrolled client access is a security and compliance risk that outweighs the convenience benefit.

**The bridge**: Microsoft's approach is to pre-register the most common clients (VS Code, Copilot Studio) and provide PowerShell/admin tooling for custom clients. This trades convenience for governance — the right tradeoff for enterprises.

## What Might Change

Possible future evolution:
- **Constrained DCR**: Entra could allow DCR only from verified publishers or within policy guardrails
- **Admin-approved DCR**: DCR requests go into an approval queue rather than being auto-completed
- **Verified CIMD**: Entra could support CIMD but only from URLs with verified publisher attestation (similar to how app registrations can have a `verifiedPublisher`)
- **Workload Identity Federation for DCR**: Clients prove their identity via federated credentials before registration
- **ASM support**: Entra could add `/.well-known/oauth-authorization-server` to reduce the OIDC discovery fallback chain

None of these are announced. They're plausible directions based on the gap between the spec and Entra's current capabilities.

## Key Takeaway

> **Entra's lack of CIMD and DCR isn't a bug — it's a feature for enterprises.** The MCP spec's requirement levels acknowledge this: DCR is "MAY" (not even SHOULD), and CIMD is "SHOULD" (not MUST). Pre-registered client IDs remain the first-priority registration method. Entra's approach is: "We'll tell you who the clients are, you don't get to self-register or self-declare." For enterprises managing thousands of identities under regulatory scrutiny, this is the right default.
