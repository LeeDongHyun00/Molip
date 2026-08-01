-- Keep an append-only, server-authored record of the exact legal documents
-- accepted by each account. Product APIs require the current document pair,
-- while profile and consent endpoints remain available so existing users can
-- review and accept a new version without losing access to account controls.

begin;

create table public.account_consents (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    terms_version text not null,
    privacy_version text not null,
    locale text not null,
    age_confirmed_14_plus boolean not null,
    terms_accepted boolean not null,
    privacy_acknowledged boolean not null,
    accepted_at timestamptz not null default clock_timestamp(),
    source text not null default 'web',
    constraint account_consents_supported_locale check (
        locale in ('ko', 'en', 'ja', 'zh-CN')
    ),
    constraint account_consents_age_confirmed check (
        age_confirmed_14_plus
    ),
    constraint account_consents_terms_accepted check (
        terms_accepted
    ),
    constraint account_consents_privacy_acknowledged check (
        privacy_acknowledged
    ),
    constraint account_consents_source check (source = 'web'),
    constraint account_consents_document_pair_unique unique (
        user_id,
        terms_version,
        privacy_version
    )
);

create index account_consents_user_accepted_idx
    on public.account_consents(user_id, accepted_at desc);

alter table public.account_consents enable row level security;

revoke all on table public.account_consents from public, anon, authenticated;

create or replace function public.api_current_consent_status()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    with current_consent as (
        select consent.accepted_at
          from public.account_consents as consent
         where consent.user_id = public._molip_require_user()
           and consent.terms_version = '2026-07-30'
           and consent.privacy_version = '2026-07-30'
         order by consent.accepted_at desc
         limit 1
    )
    select jsonb_build_object(
        'consent_required',
        not exists (select 1 from current_consent),
        'consent_version',
        case
            when exists (select 1 from current_consent)
            then '2026-07-30'::text
            else null
        end,
        'required_version',
        '2026-07-30'::text,
        'accepted_at',
        (select accepted_at from current_consent)
    );
$$;

create or replace function public.api_record_current_consent(
    document_version text,
    locale text,
    age_confirmed_14_plus boolean,
    terms_accepted boolean,
    privacy_acknowledged boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_locale text := locale;
begin
    if document_version is distinct from '2026-07-30' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: document_version is not current';
    end if;
    if v_locale is null
       or v_locale not in ('ko', 'en', 'ja', 'zh-CN')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: locale is not supported';
    end if;
    if age_confirmed_14_plus is distinct from true
       or terms_accepted is distinct from true
       or privacy_acknowledged is distinct from true
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: all legal confirmations are required';
    end if;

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
        v_user,
        document_version,
        document_version,
        v_locale,
        age_confirmed_14_plus,
        terms_accepted,
        privacy_acknowledged
    )
    on conflict (user_id, terms_version, privacy_version) do nothing;

    -- Consent records the language of the reviewed legal documents, but it
    -- does not initialize timezone preferences that the consent form never
    -- collected. OAuth profiles must remain claimable until the client sends
    -- both locale and timezone through the preference-claim endpoint.
    update public.profiles as profile
       set locale = v_locale
     where profile.id = v_user;

    return public.api_current_consent_status();
end;
$$;

create or replace function public.api_require_current_consent()
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
begin
    if not exists (
        select 1
          from public.account_consents as consent
         where consent.user_id = v_user
           and consent.terms_version = '2026-07-30'
           and consent.privacy_version = '2026-07-30'
    )
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;
end;
$$;

revoke all on function public.api_current_consent_status()
    from public, anon;
revoke all on function public.api_record_current_consent(
    text,
    text,
    boolean,
    boolean,
    boolean
) from public, anon;
revoke all on function public.api_require_current_consent()
    from public, anon;

grant execute on function public.api_current_consent_status()
    to authenticated;
grant execute on function public.api_record_current_consent(
    text,
    text,
    boolean,
    boolean,
    boolean
) to authenticated;
grant execute on function public.api_require_current_consent()
    to authenticated;

comment on table public.account_consents is
    'Append-only legal acceptance ledger. Rows are created only by the validation RPC and are removed by the auth.users account-deletion cascade.';
comment on function public.api_record_current_consent(
    text,
    text,
    boolean,
    boolean,
    boolean
) is
    'Idempotently records acceptance of the exact current terms/privacy pair for auth.uid().';

commit;
