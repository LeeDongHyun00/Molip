-- Server-side plan generation now sends goals to Anthropic's Claude API
-- instead of Google's Gemini API. The feature consent names the provider, so
-- its version moves and every user accepts the new recipient before their
-- next generation; consents given for Gemini no longer match.
--
-- CREATE OR REPLACE keeps the function's owner and the grants revoked in
-- 20261023010000_plan_generation.sql.
create or replace function public._molip_plan_generation_consent_version()
returns text
language sql
immutable
set search_path = pg_catalog
as $$
    select '2026-10-31'::text
$$;
