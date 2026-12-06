begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_app_meta_data)
values
    (
        'a8111111-1111-4111-8111-111111111111',
        'gpt-import-primary@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'a8222222-2222-4222-8222-222222222222',
        'gpt-import-secondary@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    );

insert into public.account_consents(
    user_id,
    terms_version,
    privacy_version,
    locale,
    age_confirmed_14_plus,
    terms_accepted,
    privacy_acknowledged
)
values
    (
        'a8111111-1111-4111-8111-111111111111',
        public._molip_current_legal_version(),
        public._molip_current_legal_version(),
        'en',
        true,
        true,
        true
    ),
    (
        'a8222222-2222-4222-8222-222222222222',
        '2026-08-01',
        '2026-08-01',
        'en',
        true,
        true,
        true
    );

insert into public.oauth_action_clients(
    client_id,
    client_secret_hash,
    client_name,
    redirect_uri
)
values (
    'gpt-action-import-client',
    public._molip_oauth_hash('molip_secret_import_test_01234567890123456789'),
    'Molip GPT import pgTAP client',
    'https://chat.openai.com/aip/g-test/oauth/callback'
);

insert into public.oauth_action_endpoint_clients(endpoint, client_id)
values ('gpt.roadmaps.create', 'gpt-action-import-client');

insert into public.oauth_action_clients(
    client_id,
    client_secret_hash,
    client_name,
    redirect_uri
)
values (
    'gpt-action-other-client',
    public._molip_oauth_hash('molip_secret_other_test_012345678901234567890'),
    'Other enabled Action client',
    'https://chat.openai.com/aip/g-other-test/oauth/callback'
);

with primary_grant as (
    insert into public.oauth_action_grants(user_id, client_id)
    values (
        'a8111111-1111-4111-8111-111111111111',
        'gpt-action-import-client'
    )
    returning grant_id
)
insert into public.oauth_action_access_tokens(token_hash, grant_id, expires_at)
select
    public._molip_oauth_hash(
        'molip_at_import_primary_012345678901234567890123456789'
    ),
    primary_grant.grant_id,
    clock_timestamp() + interval '1 hour'
from primary_grant;

with secondary_grant as (
    insert into public.oauth_action_grants(user_id, client_id)
    values (
        'a8222222-2222-4222-8222-222222222222',
        'gpt-action-import-client'
    )
    returning grant_id
)
insert into public.oauth_action_access_tokens(token_hash, grant_id, expires_at)
select
    public._molip_oauth_hash(
        'molip_at_import_secondary_0123456789012345678901234567'
    ),
    secondary_grant.grant_id,
    clock_timestamp() + interval '1 hour'
from secondary_grant;

with other_client_grant as (
    insert into public.oauth_action_grants(user_id, client_id)
    values (
        'a8111111-1111-4111-8111-111111111111',
        'gpt-action-other-client'
    )
    returning grant_id
)
insert into public.oauth_action_access_tokens(token_hash, grant_id, expires_at)
select
    public._molip_oauth_hash(
        'molip_at_import_other_client_01234567890123456789012345'
    ),
    other_client_grant.grant_id,
    clock_timestamp() + interval '1 hour'
from other_client_grant;

create temporary table gpt_roadmap_import_fixtures (
    name text primary key,
    payload jsonb not null
) on commit drop;

insert into pg_temp.gpt_roadmap_import_fixtures(name, payload)
values
    (
        'happy',
        $json$
        {
          "project": {"name": "GPT launch plan", "color": "#2563EB"},
          "stages": [
            {
              "title": "Discovery",
              "description": "Confirm the problem and audience",
              "start_date": "2026-08-03",
              "target_date": "2026-08-09",
              "tasks": [
                {
                  "title": "Interview users",
                  "notes": "Speak with five target users",
                  "estimate_minutes": 90,
                  "priority": 4,
                  "scheduled_date": "2026-08-04"
                },
                {"title": "Define scope", "estimate_minutes": 45}
              ]
            },
            {"title": "Build", "tasks": [{"title": "Ship MVP"}]}
          ]
        }
        $json$::jsonb
    ),
    (
        'minimal',
        '{"project":{"name":"Minimal plan"},"stages":[{"title":"Only stage","tasks":[{"title":"Only task"}]}]}'::jsonb
    ),
    (
        'sentinel',
        '{"project":{"name":"Atomic rollback sentinel"},"stages":[{"title":"Must roll back","tasks":[{"title":"Inserted before sentinel"},{"title":"__GPT_IMPORT_ROLLBACK_SENTINEL__"}]}]}'::jsonb
    );

select ok(
    has_function_privilege(
        'service_role',
        'public.api_import_gpt_roadmap_oauth(text,jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public.api_import_gpt_roadmap_oauth(text,jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public.api_import_gpt_roadmap(jsonb,text)',
        'EXECUTE'
    ),
    'only service-role code can execute the opaque-token wrapper and internal import'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_unknown_0123456789012345678901234567890123',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'minimal'),
            'gpt-invalid-token'
        )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired',
    'an unknown opaque access token fails closed'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_other_client_01234567890123456789012345',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'minimal'),
            'gpt-wrong-client-token'
        )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired',
    'a valid token from another enabled roadmap.write client fails the endpoint audience check'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            '{"project":{"name":"No stages"},"stages":[]}'::jsonb,
            'gpt-empty-stages'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: stages must contain 1 to 12 items',
    'the wrapper preserves graph validation before writes'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            jsonb_build_object(
                'project', jsonb_build_object('name', 'Too many stages'),
                'stages', (
                    select jsonb_agg(
                        jsonb_build_object(
                            'title', 'Stage ' || n,
                            'tasks', jsonb_build_array(jsonb_build_object('title', 'Task'))
                        ) order by n
                    )
                    from generate_series(1, 13) as item(n)
                )
            ),
            'gpt-stage-limit'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: stages must contain 1 to 12 items',
    'the twelve-stage limit is enforced through the opaque-token path'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            jsonb_set(
                (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
                '{project}',
                '{"name":"Forbidden owner","user_id":"a8222222-2222-4222-8222-222222222222"}'::jsonb
            ),
            'gpt-owner-field'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: invalid project payload',
    'the Action cannot select a Molip owner in its payload'
);

select lives_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
            'gpt-import-happy-0001'
        )
    $$,
    'a valid opaque access token imports the complete roadmap atomically'
);

select is(
    public.api_import_gpt_roadmap_oauth(
        'molip_at_import_primary_012345678901234567890123456789',
        (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
        'gpt-import-happy-0001'
    ) - array['project', 'created']::text[],
    '{}'::jsonb,
    'the Action response exposes only project identity and aggregate counts'
);

select is(
    public.api_import_gpt_roadmap_oauth(
        'molip_at_import_primary_012345678901234567890123456789',
        (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
        'gpt-import-happy-0001'
    ) -> 'created',
    '{"stages":2,"tasks":3}'::jsonb,
    'the minimal response reports exact persisted graph counts'
);

select results_eq(
    $$
        select
            project.name,
            project.color,
            count(distinct stage.id),
            count(task_row.id)
        from public.projects as project
        join public.roadmap_stages as stage on stage.project_id = project.id
        join public.tasks as task_row on task_row.roadmap_stage_id = stage.id
        where project.user_id = 'a8111111-1111-4111-8111-111111111111'
          and project.name = 'GPT launch plan'
        group by project.id, project.name, project.color
    $$,
    $$ values ('GPT launch plan'::text, '#2563EB'::text, 2::bigint, 3::bigint) $$,
    'one project owns the exact submitted stage and task graph'
);

select is(
    public.api_import_gpt_roadmap_oauth(
        'molip_at_import_primary_012345678901234567890123456789',
        (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
        'gpt-import-happy-0001'
    ),
    public.api_import_gpt_roadmap_oauth(
        'molip_at_import_primary_012345678901234567890123456789',
        (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
        'gpt-import-happy-0001'
    ),
    'same-key same-body replay returns the original response'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            jsonb_set(
                (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
                '{project,name}',
                '"Different request"'::jsonb
            ),
            'gpt-import-happy-0001'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'same-key different-body replay is rejected'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_secondary_0123456789012345678901234567',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'minimal'),
            'gpt-import-happy-0001'
        )
    $$,
    'P0001',
    'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted',
    'an older legal acceptance cannot use the GPT Action import'
);

insert into public.account_consents(
    user_id,
    terms_version,
    privacy_version,
    locale,
    age_confirmed_14_plus,
    terms_accepted,
    privacy_acknowledged
)
values (
    'a8222222-2222-4222-8222-222222222222',
    public._molip_current_legal_version(),
    public._molip_current_legal_version(),
    'en',
    true,
    true,
    true
);

select is(
    public.api_import_gpt_roadmap_oauth(
        'molip_at_import_secondary_0123456789012345678901234567',
        (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'minimal'),
        'gpt-import-happy-0001'
    ) #>> '{project,name}',
    'Minimal plan',
    'the same idempotency key is isolated by the user bound to the opaque token'
);

create or replace function public._test_abort_gpt_roadmap_import()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if new.title = '__GPT_IMPORT_ROLLBACK_SENTINEL__' then
        raise exception using
            errcode = 'P0001',
            message = 'TEST_SENTINEL: abort GPT roadmap import';
    end if;
    return new;
end;
$$;

create trigger zz_test_abort_gpt_roadmap_import
before insert on public.tasks
for each row execute function public._test_abort_gpt_roadmap_import();

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'sentinel'),
            'gpt-import-rollback-0001'
        )
    $$,
    'P0001',
    'TEST_SENTINEL: abort GPT roadmap import',
    'a late task failure aborts the complete import transaction'
);

drop trigger zz_test_abort_gpt_roadmap_import on public.tasks;
drop function public._test_abort_gpt_roadmap_import();

select is(
    (
        select count(*)
        from public.projects as project
        where project.user_id = 'a8111111-1111-4111-8111-111111111111'
          and project.name = 'Atomic rollback sentinel'
    ),
    0::bigint,
    'atomic rollback removes every content row written before the failure'
);

select is(
    (
        select count(*)
        from public.idempotency_keys as item
        where item.user_id = 'a8111111-1111-4111-8111-111111111111'
          and item.key = 'gpt-import-rollback-0001'
    ),
    0::bigint,
    'a failed atomic import leaves no replay record'
);

delete from public.projects as project
where project.user_id = 'a8111111-1111-4111-8111-111111111111'
  and project.name = 'GPT launch plan';

select is(
    (
        select item.response_body ->> '_molip_replay_state'
        from public.idempotency_keys as item
        where item.user_id = 'a8111111-1111-4111-8111-111111111111'
          and item.key = 'gpt-import-happy-0001'
    ),
    'project_deleted',
    'project deletion scrubs the replay cache into a non-disclosing tombstone'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'happy'),
            'gpt-import-happy-0001'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Project',
    'a deleted-project replay cannot recreate or disclose the project'
);

select is(
    (
        select count(
            public.api_import_gpt_roadmap_oauth(
                'molip_at_import_primary_012345678901234567890123456789',
                (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'minimal'),
                'gpt-import-rate-' || lpad(n::text, 4, '0')
            )
        )
        from generate_series(1, 9) as item(n)
    ),
    9::bigint,
    'nine more imports succeed while the deleted-project tombstone counts in the window'
);

select throws_ok(
    $$
        select public.api_import_gpt_roadmap_oauth(
            'molip_at_import_primary_012345678901234567890123456789',
            (select payload from pg_temp.gpt_roadmap_import_fixtures where name = 'minimal'),
            'gpt-import-rate-blocked'
        )
    $$,
    'P0001',
    'MOLIP_RATE_LIMIT: At most 10 roadmap imports are allowed per hour',
    'project deletion cannot reset the ten-import hourly limit'
);

select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a8111111-1111-4111-8111-111111111111',
        'role', 'authenticated',
        'client_id', 'gpt-action-import-client',
        'app_metadata', jsonb_build_object(
            'provider', 'google',
            'providers', jsonb_build_array('google')
        )
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_create_project('Forbidden broad write', null, 'gpt-broad-write-key') $$,
    '42501',
    'MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint',
    'a direct Supabase OAuth-style JWT remains blocked from broad write RPCs'
);

select throws_ok(
    $$ select public.api_delete_account() $$,
    '42501',
    'MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint',
    'a direct Supabase OAuth-style JWT remains blocked from account deletion'
);

reset role;
select * from finish();
rollback;
