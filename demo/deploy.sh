#!/usr/bin/env bash
# deploy.sh — Deploy the Contoso Directory MCP server to Azure App Service
#
# This script:
#   1. Creates an Azure resource group + App Service
#   2. Creates an Entra ID app registration with scopes + app roles
#   3. Configures EasyAuth v2 with PRM (Protected Resource Metadata)
#   4. Allows VS Code as an MCP client
#   5. Deploys the code
#
# Prerequisites:
#   - Azure CLI installed and logged in (az login)
#   - Node.js 22+ installed
#   - jq installed
#
# Usage:
#   chmod +x deploy.sh
#   ./deploy.sh
#
# After deployment, add to .vscode/mcp.json:
#   { "servers": { "contoso-directory": { "type": "remote", "url": "https://<APP_NAME>.azurewebsites.net/mcp" }}}

set -euo pipefail

# ---------------------------------------------------------------------------
# Configuration — change these for your environment
# ---------------------------------------------------------------------------
RESOURCE_GROUP="${RESOURCE_GROUP:-mcp-demo-rg}"
APP_NAME="${APP_NAME:-contoso-directory-mcp}"
LOCATION="${LOCATION:-centralus}"
SKU="${SKU:-B1}"                     # B1 is fine for demo; use P1V2+ for production
NODE_VERSION="22-lts"

# VS Code's well-known client ID (for pre-authorizing as an MCP client)
VSCODE_CLIENT_ID="aebc6443-996d-45c2-90f0-388ff96faa56"

# Optional: additional client IDs to allow (space-separated)
# e.g., your Foundry agent's app ID
EXTRA_CLIENT_IDS="${EXTRA_CLIENT_IDS:-}"

# ---------------------------------------------------------------------------
# Step 0: Validate prerequisites
# ---------------------------------------------------------------------------
echo "==> Checking prerequisites..."
command -v az >/dev/null 2>&1 || { echo "Error: Azure CLI (az) not found"; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "Error: jq not found"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "Error: Node.js not found"; exit 1; }

TENANT_ID=$(az account show --query tenantId -o tsv)
echo "  Tenant:         $TENANT_ID"
echo "  Resource Group: $RESOURCE_GROUP"
echo "  App Name:       $APP_NAME"
echo "  Location:       $LOCATION"
echo ""

# ---------------------------------------------------------------------------
# Step 1: Create resource group
# ---------------------------------------------------------------------------
echo "==> Creating resource group..."
az group create \
  --name "$RESOURCE_GROUP" \
  --location "$LOCATION" \
  --output none

# ---------------------------------------------------------------------------
# Step 2: Create App Service Plan + Web App
# ---------------------------------------------------------------------------
echo "==> Creating App Service plan..."
az appservice plan create \
  --name "${APP_NAME}-plan" \
  --resource-group "$RESOURCE_GROUP" \
  --sku "$SKU" \
  --is-linux \
  --output none

echo "==> Creating Web App (Node.js $NODE_VERSION)..."
az webapp create \
  --name "$APP_NAME" \
  --resource-group "$RESOURCE_GROUP" \
  --plan "${APP_NAME}-plan" \
  --runtime "NODE:${NODE_VERSION}" \
  --output none

# Set the startup command
az webapp config set \
  --name "$APP_NAME" \
  --resource-group "$RESOURCE_GROUP" \
  --startup-file "node dist/server.js" \
  --output none

# ---------------------------------------------------------------------------
# Step 3: Create Entra ID app registration
# ---------------------------------------------------------------------------
echo "==> Creating Entra ID app registration..."
APP_ID=$(az ad app create \
  --display-name "Contoso Directory MCP Server" \
  --sign-in-audience "AzureADMyOrg" \
  --query appId -o tsv)

echo "  App ID: $APP_ID"

# Set the Application ID URI
az ad app update --id "$APP_ID" \
  --identifier-uris "api://$APP_ID"

# ---------------------------------------------------------------------------
# Step 4: Expose user_impersonation scope (for delegated / VS Code flow)
# ---------------------------------------------------------------------------
echo "==> Adding user_impersonation scope..."
SCOPE_ID=$(python3 -c "import uuid; print(uuid.uuid4())")

# Get the app's object ID (needed for Graph REST calls)
APP_OBJECT_ID=$(az ad app show --id "$APP_ID" --query id -o tsv)

# Use Microsoft Graph REST API directly — the az ad app update --set
# approach fails when the 'api' property hasn't been initialized yet
az rest \
  --method PATCH \
  --url "https://graph.microsoft.com/v1.0/applications/$APP_OBJECT_ID" \
  --headers "Content-Type=application/json" \
  --body "{
    \"api\": {
      \"oauth2PermissionScopes\": [{
        \"id\": \"$SCOPE_ID\",
        \"adminConsentDisplayName\": \"Access MCP tools on behalf of user\",
        \"adminConsentDescription\": \"Allows the application to access Contoso Directory MCP tools on behalf of the signed-in user\",
        \"userConsentDisplayName\": \"Access MCP tools\",
        \"userConsentDescription\": \"Allows the app to access Contoso Directory MCP tools on your behalf\",
        \"isEnabled\": true,
        \"type\": \"User\",
        \"value\": \"user_impersonation\"
      }]
    }
  }"

# ---------------------------------------------------------------------------
# Step 5: Add MCP.Access app role (for agent identity / client_credentials)
# ---------------------------------------------------------------------------
echo "==> Adding MCP.Access app role..."
ROLE_ID=$(python3 -c "import uuid; print(uuid.uuid4())")
az rest \
  --method PATCH \
  --url "https://graph.microsoft.com/v1.0/applications/$APP_OBJECT_ID" \
  --headers "Content-Type=application/json" \
  --body "{
    \"appRoles\": [{
      \"id\": \"$ROLE_ID\",
      \"displayName\": \"MCP Access\",
      \"value\": \"MCP.Access\",
      \"allowedMemberTypes\": [\"Application\"],
      \"description\": \"Allows agents to call MCP tools using client_credentials flow\",
      \"isEnabled\": true
    }]
  }"

# ---------------------------------------------------------------------------
# Step 6: Create service principal for the app
# ---------------------------------------------------------------------------
echo "==> Creating service principal..."
SP_ID=$(az ad sp create --id "$APP_ID" --query id -o tsv 2>/dev/null || \
        az ad sp show --id "$APP_ID" --query id -o tsv)
echo "  Service Principal ID: $SP_ID"

# ---------------------------------------------------------------------------
# Step 7: Configure EasyAuth v2
# ---------------------------------------------------------------------------
echo "==> Configuring EasyAuth v2..."

# Build the allowed client applications list
ALLOWED_CLIENTS="[\"$VSCODE_CLIENT_ID\""
for cid in $EXTRA_CLIENT_IDS; do
  ALLOWED_CLIENTS="$ALLOWED_CLIENTS,\"$cid\""
done
ALLOWED_CLIENTS="$ALLOWED_CLIENTS]"

echo "  Allowed clients: $ALLOWED_CLIENTS"

# Use the ARM REST API directly to write the full authsettingsV2 config.
# This avoids issues with the az webapp auth CLI (v1/v2 conflicts, missing
# flags, extension requirements) by writing the complete config in one shot.
SUBSCRIPTION_ID=$(az account show --query id -o tsv)
AUTH_URL="https://management.azure.com/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Web/sites/$APP_NAME/config/authsettingsV2?api-version=2023-12-01"

az rest \
  --method PUT \
  --url "$AUTH_URL" \
  --body "$(cat <<EOFAUTH
{
  "properties": {
    "platform": {
      "enabled": true,
      "runtimeVersion": "~2"
    },
    "globalValidation": {
      "unauthenticatedClientAction": "Return401",
      "requireAuthentication": true
    },
    "identityProviders": {
      "azureActiveDirectory": {
        "enabled": true,
        "registration": {
          "clientId": "$APP_ID",
          "openIdIssuer": "https://login.microsoftonline.com/$TENANT_ID/v2.0"
        },
        "validation": {
          "allowedAudiences": ["api://$APP_ID"],
          "allowedClientApplications": $ALLOWED_CLIENTS
        }
      }
    }
  }
}
EOFAUTH
  )" \
  --output none

# ---------------------------------------------------------------------------
# Step 8: Enable PRM (Protected Resource Metadata)
# ---------------------------------------------------------------------------
echo "==> Enabling PRM..."
az webapp config appsettings set \
  --name "$APP_NAME" \
  --resource-group "$RESOURCE_GROUP" \
  --settings "WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES=api://$APP_ID/user_impersonation" \
  --output none

# ---------------------------------------------------------------------------
# Step 9: Build and deploy
# ---------------------------------------------------------------------------
echo "==> Building TypeScript..."
npm run build

echo "==> Deploying to App Service..."
# Create a zip of the deployment artifacts
DEPLOY_DIR=$(mktemp -d)
cp -r dist/ "$DEPLOY_DIR/dist/"
cp package.json "$DEPLOY_DIR/"
cp -r node_modules/ "$DEPLOY_DIR/node_modules/" 2>/dev/null || true

(cd "$DEPLOY_DIR" && zip -r deploy.zip . -x "*.ts" "*.map")

az webapp deploy \
  --name "$APP_NAME" \
  --resource-group "$RESOURCE_GROUP" \
  --src-path "$DEPLOY_DIR/deploy.zip" \
  --type zip \
  --output none

rm -rf "$DEPLOY_DIR"

# ---------------------------------------------------------------------------
# Done!
# ---------------------------------------------------------------------------
APP_URL="https://${APP_NAME}.azurewebsites.net"

echo ""
echo "================================================================"
echo "  Deployment complete!"
echo "================================================================"
echo ""
echo "  MCP Server URL:   ${APP_URL}/mcp"
echo "  Health Check:     ${APP_URL}/health"
echo "  PRM Document:     ${APP_URL}/.well-known/oauth-protected-resource"
echo ""
echo "  App Registration: $APP_ID"
echo "  Tenant:           $TENANT_ID"
echo ""
echo "  Add to .vscode/mcp.json:"
echo ""
echo "  {"
echo "    \"servers\": {"
echo "      \"contoso-directory\": {"
echo "        \"type\": \"remote\","
echo "        \"url\": \"${APP_URL}/mcp\","
echo "        \"transport\": \"streamable-http\""
echo "      }"
echo "    }"
echo "  }"
echo ""
echo "  To test the PRM endpoint:"
echo "    curl -s ${APP_URL}/.well-known/oauth-protected-resource | jq ."
echo ""
echo "  To test the auth flow (should return 401):"
echo "    curl -v -X POST ${APP_URL}/mcp \\"
echo "      -H 'Content-Type: application/json' \\"
echo "      -d '{\"jsonrpc\":\"2.0\",\"method\":\"initialize\",\"id\":1}'"
echo ""
