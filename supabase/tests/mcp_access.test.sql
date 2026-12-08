begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

select ok(not has_function_privilege('anon', 'public._molip_mcp_user(text)', 'execute'), 'anonymous cannot resolve MCP identities');
select ok(not has_function_privilege('authenticated', 'public._molip_mcp_user(text)', 'execute'), 'web users cannot resolve MCP identities');
select ok(has_function_privilege('service_role', 'public._molip_mcp_user(text)', 'execute'), 'Edge can resolve MCP identities');
select ok(not has_function_privilege('anon', 'public.api_import_mcp_roadmap_oauth(text,jsonb,text)', 'execute'), 'anonymous cannot import MCP roadmaps');
select ok(not has_function_privilege('authenticated', 'public.api_import_mcp_roadmap_oauth(text,jsonb,text)', 'execute'), 'web users cannot import using the privileged broker');
select ok(has_function_privilege('service_role', 'public.api_import_mcp_roadmap_oauth(text,jsonb,text)', 'execute'), 'Edge can import authenticated MCP roadmaps');
select ok(not has_function_privilege('anon', 'public._molip_require_mcp_pkce()', 'execute'), 'anonymous cannot call PKCE trigger');
select ok(not has_function_privilege('authenticated', 'public._molip_require_mcp_pkce()', 'execute'), 'web users cannot call PKCE trigger');
select ok(not has_function_privilege('anon', 'public._molip_mcp_grant(text)', 'execute') and not has_function_privilege('authenticated', 'public._molip_mcp_grant(text)', 'execute') and not has_function_privilege('service_role', 'public._molip_mcp_grant(text)', 'execute'), 'no API role can resolve MCP grants directly');
select ok(not has_function_privilege('anon', 'public._molip_oauth_redirect_allowed(text,text)', 'execute') and not has_function_privilege('authenticated', 'public._molip_oauth_redirect_allowed(text,text)', 'execute') and not has_function_privilege('service_role', 'public._molip_oauth_redirect_allowed(text,text)', 'execute'), 'no API role can call the redirect check');
select ok(not has_function_privilege('anon', 'public._molip_oauth_account_allowed(uuid)', 'execute') and not has_function_privilege('authenticated', 'public._molip_oauth_account_allowed(uuid)', 'execute') and not has_function_privilege('service_role', 'public._molip_oauth_account_allowed(uuid)', 'execute'), 'no API role can call the account check');
select ok(not has_function_privilege('anon', 'public.api_oauth_upsert_metadata_client(text,text,text[],integer)', 'execute') and not has_function_privilege('authenticated', 'public.api_oauth_upsert_metadata_client(text,text,text[],integer)', 'execute'), 'web roles cannot register metadata clients');
select ok(has_function_privilege('service_role', 'public.api_oauth_upsert_metadata_client(text,text,text[],integer)', 'execute'), 'Edge can register metadata clients');
select ok(not has_function_privilege('anon', 'public.api_oauth_record_public_token_attempt(text,text,text)', 'execute') and not has_function_privilege('authenticated', 'public.api_oauth_record_public_token_attempt(text,text,text)', 'execute'), 'web roles cannot record public token attempts');
select ok(has_function_privilege('service_role', 'public.api_oauth_record_public_token_attempt(text,text,text)', 'execute'), 'Edge can record public token attempts');
select ok(not has_function_privilege('anon', 'public.api_oauth_exchange_public_authorization_code(text,text,text,text)', 'execute') and not has_function_privilege('authenticated', 'public.api_oauth_exchange_public_authorization_code(text,text,text,text)', 'execute'), 'web roles cannot exchange public client codes');
select ok(has_function_privilege('service_role', 'public.api_oauth_exchange_public_authorization_code(text,text,text,text)', 'execute'), 'Edge can exchange public client codes');
select ok(not has_function_privilege('anon', 'public.api_oauth_refresh_public_access_token(text,text,text)', 'execute') and not has_function_privilege('authenticated', 'public.api_oauth_refresh_public_access_token(text,text,text)', 'execute'), 'web roles cannot refresh public client tokens');
select ok(has_function_privilege('service_role', 'public.api_oauth_refresh_public_access_token(text,text,text)', 'execute'), 'Edge can refresh public client tokens');
select throws_ok($$select public._molip_mcp_user(null)$$, '42501', 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token', 'missing token fails closed');
select throws_ok($$select public._molip_mcp_user(repeat('x', 64))$$, '42501', 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token', 'unbound token fails closed');

select * from finish();
rollback;
