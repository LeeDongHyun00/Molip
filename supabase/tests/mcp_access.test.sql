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
select throws_ok($$select public._molip_mcp_user(null)$$, '42501', 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token', 'missing token fails closed');
select throws_ok($$select public._molip_mcp_user(repeat('x', 64))$$, '42501', 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token', 'unbound token fails closed');

select * from finish();
rollback;
