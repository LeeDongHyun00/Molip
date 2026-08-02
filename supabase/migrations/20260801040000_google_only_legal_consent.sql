-- Advance the current legal document pair for required Google authentication.
-- The append-only account_consents ledger is intentionally unchanged so prior
-- acceptance rows remain available as an audit trail.

begin;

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
           and consent.terms_version = '2026-08-01'
           and consent.privacy_version = '2026-08-01'
         order by consent.accepted_at desc
         limit 1
    )
    select jsonb_build_object(
        'consent_required',
        not exists (select 1 from current_consent),
        'consent_version',
        case
            when exists (select 1 from current_consent)
            then '2026-08-01'::text
            else null
        end,
        'required_version',
        '2026-08-01'::text,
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
    if document_version is distinct from '2026-08-01' then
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
           and consent.terms_version = '2026-08-01'
           and consent.privacy_version = '2026-08-01'
    )
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;
end;
$$;

comment on function public.api_record_current_consent(
    text,
    text,
    boolean,
    boolean,
    boolean
) is
    'Idempotently records acceptance of the exact current terms/privacy pair for auth.uid().';

commit;
