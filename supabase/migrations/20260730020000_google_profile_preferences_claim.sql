-- Let the first authenticated Molip client initialize preferences that an
-- OAuth provider cannot carry through account creation. Existing profiles are
-- marked initialized before the signup trigger starts creating claimable
-- profiles, so a later login can never overwrite a saved preference.

begin;

alter table public.profiles
    add column preferences_initialized boolean not null default false;

update public.profiles
   set preferences_initialized = true;

create or replace function public._molip_handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_timezone text := coalesce(new.raw_user_meta_data ->> 'timezone', 'UTC');
    v_locale text := coalesce(new.raw_user_meta_data ->> 'locale', 'ko');
    v_timezone_valid boolean;
    v_locale_valid boolean;
begin
    v_timezone_valid :=
        coalesce(new.raw_user_meta_data, '{}'::jsonb) ? 'timezone'
        and char_length(v_timezone) between 1 and 64
        and exists (
            select 1
              from pg_catalog.pg_timezone_names as zones
             where zones.name = v_timezone
        );
    v_locale_valid :=
        coalesce(new.raw_user_meta_data, '{}'::jsonb) ? 'locale'
        and v_locale in ('ko', 'en', 'ja', 'zh-CN');

    if not v_timezone_valid then
        v_timezone := 'UTC';
    end if;
    if not v_locale_valid then
        v_locale := 'ko';
    end if;

    insert into public.profiles(
        id,
        timezone,
        locale,
        preferences_initialized
    )
    values (
        new.id,
        v_timezone,
        v_locale,
        v_timezone_valid and v_locale_valid
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

create or replace function public.api_claim_profile_preferences(
    timezone text,
    locale text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_email text;
    v_timezone text;
    v_locale text;
    v_initialized boolean;
begin
    if timezone is null
       or char_length(timezone) not between 1 and 64
       or not exists (
           select 1
             from pg_catalog.pg_timezone_names as zones
            where zones.name = timezone
       )
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: timezone must be a valid IANA timezone';
    end if;

    if locale is null or locale not in ('ko', 'en', 'ja', 'zh-CN') then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: locale is not supported';
    end if;

    select
        profile.timezone,
        profile.locale,
        profile.preferences_initialized
      into
        v_timezone,
        v_locale,
        v_initialized
      from public.profiles as profile
     where profile.id = v_user
     for update;

    if not found then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_INTERNAL: User profile has not been initialized';
    end if;

    if not v_initialized then
        v_timezone := timezone;
        v_locale := locale;
        v_initialized := true;

        update public.profiles as profile
           set timezone = v_timezone,
               locale = v_locale,
               preferences_initialized = true
         where profile.id = v_user;
    end if;

    select coalesce(users.email, '')
      into v_email
      from auth.users as users
     where users.id = v_user;

    return jsonb_build_object(
        'id', v_user,
        'email', v_email,
        'timezone', v_timezone,
        'locale', v_locale,
        'preferences_initialized', v_initialized
    );
end;
$$;

create or replace function public.api_update_profile(
    patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_timezone text;
    v_locale text;
    v_email text;
begin
    if patch is null
       or jsonb_typeof(patch) <> 'object'
       or patch = '{}'::jsonb
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: At least one profile field is required';
    end if;

    if exists (
        select 1
          from jsonb_object_keys(patch) as field(name)
         where field.name not in ('timezone', 'locale')
    )
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: Profile contains unsupported fields';
    end if;

    select profile.timezone, profile.locale
      into v_timezone, v_locale
      from public.profiles as profile
     where profile.id = v_user
     for update;

    if patch ? 'timezone' then
        if jsonb_typeof(patch -> 'timezone') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: timezone must be a valid IANA timezone';
        end if;
        v_timezone := patch ->> 'timezone';
        if char_length(v_timezone) not between 1 and 64
           or not exists (
               select 1
                 from pg_catalog.pg_timezone_names as zones
                where zones.name = v_timezone
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: timezone must be a valid IANA timezone';
        end if;
    end if;

    if patch ? 'locale' then
        if jsonb_typeof(patch -> 'locale') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: locale is not supported';
        end if;
        v_locale := patch ->> 'locale';
        if v_locale not in ('ko', 'en', 'ja', 'zh-CN') then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: locale is not supported';
        end if;
    end if;

    update public.profiles as profile
       set timezone = v_timezone,
           locale = v_locale,
           preferences_initialized = true
     where profile.id = v_user;

    select coalesce(users.email, '')
      into v_email
      from auth.users as users
     where users.id = v_user;

    return jsonb_build_object(
        'id', v_user,
        'email', v_email,
        'timezone', v_timezone,
        'locale', v_locale,
        'preferences_initialized', true
    );
end;
$$;

revoke all on function public._molip_handle_new_auth_user()
    from public, anon, authenticated, service_role;
revoke all on function public.api_claim_profile_preferences(text, text)
    from public, anon;
grant execute on function public.api_claim_profile_preferences(text, text)
    to authenticated;

comment on column public.profiles.preferences_initialized is
    'True once explicit app metadata or the atomic first-client claim has set timezone and locale.';
comment on function public.api_claim_profile_preferences(text, text) is
    'Atomically applies timezone and locale only while the authenticated profile remains uninitialized.';

commit;
