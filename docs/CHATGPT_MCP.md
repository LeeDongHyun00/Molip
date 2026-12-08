# Molip ChatGPT MCP connection

The MCP endpoint is `https://www.molip.app/mcp`. It uses stateless Streamable
HTTP and OAuth with an independently registered confidential client, required
S256 PKCE, and the exact resource `https://www.molip.app/mcp`.

## User experience

1. ChatGPT calls `preview_roadmap` with the complete proposed project, stages,
   and tasks. The response is normalized and nothing is stored.
2. ChatGPT shows the entire preview and asks the user to approve it. A login
   or connection approval is not approval to save a roadmap.
3. `save_roadmap` creates one new project atomically and returns its Molip URL.
   Reuse the same request UUID and payload for one user-approved retry within
   24 hours. Never generate a new ID to retry an uncertain save.

The connection cannot read, modify, or delete existing projects. The model
instructions and write-tool confirmation govern approval; the server does not
claim to verify what the user said in ChatGPT. Molip settings' GPT disconnect
revokes both GPT Action and MCP grants. Existing GPT Action credentials remain
separate and neither endpoint accepts the other's access tokens.

## Deployment and account connection

Use the controlled release procedure in `DEPLOYMENT.md`: quality gates, exact
main commit, staged Vercel deployment, database migration, Edge deployment,
frontend promotion, and public smoke. This change does not install a ChatGPT
plugin automatically and does not publish a GPT or bypass account restrictions.

After deploying, verify these credential-free routes return JSON, never SPA HTML:

- `GET /.well-known/oauth-protected-resource/mcp`: resource metadata.
- `GET /.well-known/oauth-authorization-server`: issuer, endpoints, S256.
- `POST /mcp` without a token: HTTP 401 and `WWW-Authenticate` metadata link.

In ChatGPT, open Settings → Security and login → Developer mode, then Plugins
to create a private MCP connection. Use OAuth and the MCP URL above. Enabling
developer mode and granting a new connection require the account owner's
approval. Keep CSP enforcement enabled if offered; this server has no remote UI.

This release uses pre-registered credentials, not dynamic registration. Obtain
the **exact callback URL displayed or documented for this ChatGPT connection**;
do not reuse the GPT editor callback or assume one.

Before registering, list the enabled pre-registered clients already bound to
the MCP endpoint in the trusted database operator console. This query only
reads and shows no secrets:

```sql
select client.client_id, client.client_name, client.redirect_uri, client.created_at
  from public.oauth_action_endpoint_clients as binding
  join public.oauth_action_clients as client
    on client.client_id = binding.client_id
 where binding.endpoint = 'mcp.roadmaps.create'
   and client.registration = 'manual'
   and client.enabled
 order by client.created_at;
```

If a listed client already serves this connection, decide whether to keep it
or replace it before you continue: each run of the registration SQL below
creates another live secret. In the same console, register a dedicated client
using:

```sql
begin;
with registered as (
  select public.api_oauth_register_action_client(
    'Molip ChatGPT MCP',
    'REPLACE_WITH_EXACT_CHATGPT_HTTPS_CALLBACK',
    'https://www.molip.app',
    null
  ) as credentials
), binding as (
  insert into public.oauth_action_endpoint_clients(endpoint, client_id)
  select 'mcp.roadmaps.create', credentials->>'client_id' from registered
  returning client_id
)
select credentials from registered, binding;
commit;
```

Run registration once per connection. Endpoint bindings are keyed by client ID,
so the MCP endpoint accepts several clients and running the SQL again does not
fail: it registers and binds another client with a new ID and secret. If that
happens by mistake, disable the unused client (`enabled = false` in
`public.oauth_action_clients`) so no extra live secret remains. The GPT Action
endpoint still accepts only one bound client. Transfer the returned client ID
and secret directly into ChatGPT's OAuth settings; never put the secret in
source control, conversation, screenshots, or test logs. Store it in the
operator's password manager. This is a narrow client secret, never a Supabase
service-role key or Vercel token.

## Verification

`mcp_test.ts` verifies protocol responses, tool contracts, uncertain-save errors,
and resource/PKCE parsing. `mcp_e2e.mjs` runs against an explicitly selected local
Supabase stack with synthetic accounts and the official MCP client SDK. It
checks initialization, discovery, non-writing preview, database persistence,
idempotency, user isolation, missing legal acceptance, cross-endpoint token
rejection, PKCE, code replay, refresh replay, and expiry. It refuses non-local
URLs or a stack with existing endpoint bindings and removes only its fixtures.

Final acceptance requires an actual ChatGPT preview → explicit approval → save
→ open Molip round trip, plus connection revocation. Local protocol tests alone
do not establish ChatGPT compatibility or public directory approval.

Official references:
- https://developers.openai.com/plugins/build/mcp-server
- https://developers.openai.com/plugins/build/auth
- https://developers.openai.com/plugins/deploy/connect-chatgpt
