begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_user_meta_data)
values (
    '55555555-5555-4555-8555-555555555555',
    'today-carryover-pagination@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

insert into public.tasks(
    id,
    user_id,
    title,
    due_at,
    scheduled_date,
    planned_start_time,
    planned_end_time,
    planned_end_day_offset,
    completed_at,
    created_at
)
values
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        '55555555-5555-4555-8555-555555555555',
        'Carry-page-fixture today',
        null,
        (clock_timestamp() at time zone 'Asia/Seoul')::date,
        '09:00',
        '10:00',
        0,
        null,
        clock_timestamp() - interval '1 minute'
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
        '55555555-5555-4555-8555-555555555555',
        'Carry-page-fixture overnight newer',
        (
            (clock_timestamp() at time zone 'Asia/Seoul')::date::timestamp
            at time zone 'Asia/Seoul'
        ) + interval '30 minutes',
        (clock_timestamp() at time zone 'Asia/Seoul')::date - 1,
        '23:00',
        '00:30',
        1,
        null,
        clock_timestamp() - interval '2 minutes'
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
        '55555555-5555-4555-8555-555555555555',
        'Carry-page-fixture overnight older',
        null,
        (clock_timestamp() at time zone 'Asia/Seoul')::date - 1,
        '22:30',
        '01:00',
        1,
        null,
        clock_timestamp() - interval '3 minutes'
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        '55555555-5555-4555-8555-555555555555',
        'Carry-page-fixture completed overnight',
        null,
        (clock_timestamp() at time zone 'Asia/Seoul')::date - 1,
        '21:00',
        '01:30',
        1,
        clock_timestamp(),
        clock_timestamp() - interval '4 minutes'
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd5',
        '55555555-5555-4555-8555-555555555555',
        'Carry-page-fixture previous same day',
        null,
        (clock_timestamp() at time zone 'Asia/Seoul')::date - 1,
        '19:00',
        '20:00',
        0,
        null,
        clock_timestamp() - interval '5 minutes'
    );

select set_config(
    'request.jwt.claim.sub',
    '55555555-5555-4555-8555-555555555555',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    jsonb_array_length(
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture',
                'limit', 1
            )
        ) -> 'tasks'
    ),
    1,
    'Today never returns more rows than the requested limit'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1
        )
    ) -> 'tasks' -> 0 ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    'Today preserves the created-at and id cursor ordering'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1
        )
    ) ->> 'has_more',
    'true',
    'Today has_more includes overnight rows beyond the first page'
);

select ok(
    (
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture',
                'limit', 1
            )
        ) ->> 'next_cursor'
    ) ~ '^[A-Za-z0-9_-]+$',
    'Today returns a keyset cursor when only overnight rows remain'
);

with recursive pages(page_number, response) as (
    select
        1,
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture',
                'limit', 1
            )
        )
    union all
    select
        pages.page_number + 1,
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture',
                'limit', 1,
                'cursor', pages.response ->> 'next_cursor'
            )
        )
      from pages
     where (pages.response ->> 'has_more')::boolean
       and pages.page_number < 10
),
returned as (
    select task_item.item ->> 'id' as id
      from pages
      cross join lateral jsonb_array_elements(
          pages.response -> 'tasks'
      ) as task_item(item)
),
expected(id) as (
    values
        ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1'::text),
        ('dddddddd-dddd-4ddd-8ddd-ddddddddddd2'::text),
        ('dddddddd-dddd-4ddd-8ddd-ddddddddddd3'::text)
),
returned_distinct as (
    select distinct returned.id
      from returned
),
set_delta as (
    (
        select expected.id
          from expected
        except
        select returned_distinct.id
          from returned_distinct
    )
    union all
    (
        select returned_distinct.id
          from returned_distinct
        except
        select expected.id
          from expected
    )
)
select ok(
    (select count(*) = 3 from pages)
    and (
        select bool_and(
            jsonb_array_length(pages.response -> 'tasks') <= 1
        )
          from pages
    )
    and (select count(*) = 3 from returned)
    and (select count(*) = 3 from returned_distinct)
    and not exists (select 1 from set_delta)
    and (
        select
            not (pages.response ->> 'has_more')::boolean
            and pages.response ->> 'next_cursor' is null
          from pages
         order by pages.page_number desc
         limit 1
    ),
    'the Today cursor walk returns every integrated row once and terminates'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1,
            'offset', 0
        )
    ) -> 'tasks' -> 0 ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    'Today offset zero starts at the first integrated row'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1,
            'offset', 1
        )
    ) -> 'tasks' -> 0 ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
    'Today offset one reaches an overnight row'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1,
            'offset', 2
        )
    ) -> 'tasks' -> 0 ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
    'Today offset two reaches the remaining overnight row'
);

select is(
    jsonb_array_length(
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture',
                'limit', 1,
                'offset', 3
            )
        ) -> 'tasks'
    ),
    0,
    'Today offset pagination ends after the integrated result set'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1,
            'offset', 0
        )
    ) ->> 'next_offset',
    '1',
    'Today next_offset advances by the requested page size'
);

select is(
    public.api_list_tasks(
        jsonb_build_object(
            'today', true,
            'completed', false,
            'q', 'Carry-page-fixture',
            'limit', 1,
            'offset', 1
        )
    ) -> 'tasks' -> 0 ->> 'end_day_offset',
    '1',
    'Today pagination preserves overnight end-day serialization'
);

select is(
    jsonb_array_length(
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture completed overnight'
            )
        ) -> 'tasks'
    ),
    0,
    'completed previous-day overnight tasks are not carried into Today'
);

select is(
    jsonb_array_length(
        public.api_list_tasks(
            jsonb_build_object(
                'today', true,
                'completed', false,
                'q', 'Carry-page-fixture previous same day'
            )
        ) -> 'tasks'
    ),
    0,
    'previous-day same-day tasks are not carried into Today'
);

reset role;
select * from finish(true);
rollback;
