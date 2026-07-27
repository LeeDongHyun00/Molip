import {
  useEffect,
  useState,
  type FormEvent,
} from "react";

import {
  newIdempotencyKey,
  type Project,
  type User,
} from "../api";
import { isValidTimeZone } from "../domain.js";

export function AccountSettings({
  user,
  busy,
  onUpdate,
}: {
  user: User;
  busy: boolean;
  onUpdate(timezone: string): Promise<void>;
}) {
  const [timezone, setTimezone] = useState(user.timezone);
  const [error, setError] = useState("");
  useEffect(() => setTimezone(user.timezone), [user.timezone]);

  return (
    <div className="account-settings">
      <span>{user.email}</span>
      <form
        className="account-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const nextTimezone = timezone.trim();
          if (!isValidTimeZone(nextTimezone)) {
            setError("올바른 IANA 시간대를 입력하세요.");
            return;
          }
          setError("");
          await onUpdate(nextTimezone);
        }}
      >
        <label>
          계정 시간대
          <input
            value={timezone}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "account-timezone-error" : undefined}
            onChange={(event) => setTimezone(event.target.value)}
          />
        </label>
        <button disabled={busy || timezone.trim() === user.timezone}>
          시간대 저장
        </button>
      </form>
      {error ? (
        <small
          id="account-timezone-error"
          className="error"
          role="alert"
        >
          {error}
        </small>
      ) : null}
    </div>
  );
}

interface ProjectSectionProps {
  projects: Project[];
  busy: boolean;
  onCreate(name: string, idempotencyKey: string): Promise<boolean>;
  onUpdate(project: Project, name: string): Promise<void>;
  onDelete(project: Project): Promise<void>;
}

export function ProjectSection({
  projects,
  busy,
  onCreate,
  onUpdate,
  onDelete,
}: ProjectSectionProps) {
  const [name, setName] = useState("");
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onCreate(trimmed, createKey)) {
      setName("");
      setCreateKey(newIdempotencyKey());
    }
  }

  return (
    <section className="panel" aria-labelledby="projects-title">
      <h2 id="projects-title">프로젝트</h2>
      <form className="inline-form" onSubmit={create}>
        <label>
          새 프로젝트 이름
          <input
            required
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setCreateKey(newIdempotencyKey());
            }}
          />
        </label>
        <button disabled={busy}>추가</button>
      </form>
      {projects.length === 0 ? <p>아직 프로젝트가 없습니다.</p> : null}
      <ul className="plain-list">
        {projects.map((project) => (
          <ProjectRow
            key={project.id}
            project={project}
            busy={busy}
            onUpdate={onUpdate}
            onDelete={onDelete}
          />
        ))}
      </ul>
    </section>
  );
}

function ProjectRow({
  project,
  busy,
  onUpdate,
  onDelete,
}: {
  project: Project;
  busy: boolean;
  onUpdate(project: Project, name: string): Promise<void>;
  onDelete(project: Project): Promise<void>;
}) {
  const [name, setName] = useState(project.name);
  useEffect(() => setName(project.name), [project.name]);

  return (
    <li>
      <form
        className="inline-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (name.trim() && name.trim() !== project.name) {
            await onUpdate(project, name.trim());
          }
        }}
      >
        <label className="visually-hidden" htmlFor={`project-${project.id}`}>
          {project.name} 이름
        </label>
        <input
          id={`project-${project.id}`}
          maxLength={100}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          disabled={busy || !name.trim() || name.trim() === project.name}
        >
          저장
        </button>
        <button
          className="danger"
          type="button"
          disabled={busy}
          onClick={() => void onDelete(project)}
        >
          삭제
        </button>
      </form>
    </li>
  );
}
