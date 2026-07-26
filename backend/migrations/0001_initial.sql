CREATE TABLE users (
    id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_hash text,
    timezone text NOT NULL DEFAULT 'UTC',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT users_email_normalized CHECK (email = lower(email)),
    CONSTRAINT users_email_length CHECK (char_length(email) BETWEEN 3 AND 254),
    CONSTRAINT users_timezone_length CHECK (char_length(timezone) BETWEEN 1 AND 64)
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash bytea NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT sessions_token_hash_length CHECK (octet_length(token_hash) = 32)
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
CREATE INDEX sessions_expires_at_idx ON sessions(expires_at);

CREATE TABLE projects (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL,
    color text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT projects_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
    CONSTRAINT projects_color_format CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
    CONSTRAINT projects_owner_key UNIQUE (id, user_id)
);
CREATE INDEX projects_user_id_idx ON projects(user_id);

CREATE TABLE tasks (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id uuid,
    title text NOT NULL,
    notes text NOT NULL DEFAULT '',
    estimate_minutes integer NOT NULL DEFAULT 0,
    priority smallint NOT NULL DEFAULT 2,
    due_at timestamptz,
    scheduled_date date,
    completed_at timestamptz,
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT tasks_title_length CHECK (char_length(title) BETWEEN 1 AND 300),
    CONSTRAINT tasks_notes_length CHECK (char_length(notes) <= 5000),
    CONSTRAINT tasks_estimate_range CHECK (estimate_minutes BETWEEN 0 AND 10080),
    CONSTRAINT tasks_priority_range CHECK (priority BETWEEN 0 AND 4),
    CONSTRAINT tasks_owner_key UNIQUE (id, user_id),
    CONSTRAINT tasks_project_owner_fk FOREIGN KEY (project_id, user_id)
        REFERENCES projects(id, user_id)
);
CREATE INDEX tasks_user_active_idx ON tasks(user_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX tasks_project_idx ON tasks(project_id) WHERE deleted_at IS NULL;
CREATE INDEX tasks_scheduled_date_idx ON tasks(user_id, scheduled_date) WHERE deleted_at IS NULL;
CREATE INDEX tasks_due_at_idx ON tasks(user_id, due_at) WHERE deleted_at IS NULL;
CREATE INDEX tasks_search_idx ON tasks USING gin (
    to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(notes, ''))
) WHERE deleted_at IS NULL;

CREATE TABLE timers (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id uuid NOT NULL,
    status text NOT NULL,
    started_at timestamptz NOT NULL,
    segment_started_at timestamptz,
    accumulated_milliseconds bigint NOT NULL DEFAULT 0,
    stopped_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT timers_task_owner_fk FOREIGN KEY (task_id, user_id)
        REFERENCES tasks(id, user_id),
    CONSTRAINT timers_owner_task_key UNIQUE (id, user_id, task_id),
    CONSTRAINT timers_accumulated_nonnegative CHECK (accumulated_milliseconds >= 0),
    CONSTRAINT timers_status_check CHECK (status IN ('running', 'paused', 'stopped')),
    CONSTRAINT timers_state_check CHECK (
        (status = 'running' AND segment_started_at IS NOT NULL AND stopped_at IS NULL)
        OR (status = 'paused' AND segment_started_at IS NULL AND stopped_at IS NULL)
        OR (status = 'stopped' AND segment_started_at IS NULL AND stopped_at IS NOT NULL)
    )
);
CREATE UNIQUE INDEX timers_one_active_per_user_idx
    ON timers(user_id) WHERE status IN ('running', 'paused');
CREATE INDEX timers_task_idx ON timers(task_id);
CREATE INDEX timers_user_started_idx ON timers(user_id, started_at DESC);

CREATE TABLE timer_segments (
    id uuid PRIMARY KEY,
    timer_id uuid NOT NULL,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id uuid NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT timer_segments_task_owner_fk FOREIGN KEY (task_id, user_id)
        REFERENCES tasks(id, user_id),
    CONSTRAINT timer_segments_timer_owner_fk FOREIGN KEY (timer_id, user_id, task_id)
        REFERENCES timers(id, user_id, task_id) ON DELETE CASCADE,
    CONSTRAINT timer_segments_positive CHECK (ended_at >= started_at)
);
CREATE INDEX timer_segments_report_idx ON timer_segments(user_id, started_at, ended_at);
CREATE INDEX timer_segments_task_idx ON timer_segments(task_id);

CREATE TABLE idempotency_keys (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key text NOT NULL,
    method text NOT NULL,
    path text NOT NULL,
    request_hash bytea NOT NULL,
    status_code smallint NOT NULL,
    response_body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '24 hours'),
    PRIMARY KEY (user_id, key),
    CONSTRAINT idempotency_key_length CHECK (char_length(key) BETWEEN 8 AND 200),
    CONSTRAINT idempotency_hash_length CHECK (octet_length(request_hash) = 32)
);
CREATE INDEX idempotency_expires_idx ON idempotency_keys(expires_at);
