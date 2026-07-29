import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  type Project,
  type User,
} from "../api";
import { isValidTimeZone } from "../domain.js";

const ACCOUNT_TIMEZONE_EDITOR_ID = "account-timezone-editor";
const ACCOUNT_TIMEZONE_HELP_ID = "account-timezone-help";
const ACCOUNT_TIMEZONE_PREVIEW_ID = "account-timezone-preview";
const ACCOUNT_TIMEZONE_ERROR_ID = "account-timezone-error";

const FEATURED_TIME_ZONES = [
  { city: "서울", region: "대한민국", value: "Asia/Seoul" },
  { city: "도쿄", region: "일본", value: "Asia/Tokyo" },
  { city: "상하이", region: "중국", value: "Asia/Shanghai" },
  { city: "싱가포르", region: "싱가포르", value: "Asia/Singapore" },
  { city: "런던", region: "영국", value: "Europe/London" },
  { city: "뉴욕", region: "미국 동부", value: "America/New_York" },
  {
    city: "로스앤젤레스",
    region: "미국 서부",
    value: "America/Los_Angeles",
  },
  { city: "시드니", region: "호주", value: "Australia/Sydney" },
] as const;

function detectedTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function timeZonePart(
  timeZone: string,
  date: Date,
  timeZoneName: "longGeneric" | "longOffset",
) {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone,
    timeZoneName,
  }).formatToParts(date).find((part) => part.type === "timeZoneName")?.value;
}

function formattedTimeZone(timeZone: string, date: Date) {
  try {
    const name = timeZonePart(timeZone, date, "longGeneric");
    const offset = timeZonePart(timeZone, date, "longOffset");
    return [name, offset].filter(
      (part, index, parts) => Boolean(part) && parts.indexOf(part) === index,
    ).join(" · ") || timeZone;
  } catch {
    return timeZone;
  }
}

function formattedTimeZoneOffset(timeZone: string, date: Date) {
  try {
    return timeZonePart(timeZone, date, "longOffset")?.replace("GMT", "UTC")
      ?? timeZone;
  } catch {
    return timeZone;
  }
}

export function AccountSettings({
  user,
  busy,
  onUpdate,
  onLogout,
  logoutDisabled,
}: {
  user: User;
  busy: boolean;
  onUpdate(timezone: string): Promise<void>;
  onLogout(): void;
  logoutDisabled: boolean;
}) {
  const [timezone, setTimezone] = useState(user.timezone);
  const [editingTimezone, setEditingTimezone] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [submittedTimezone, setSubmittedTimezone] = useState<string | null>(null);
  const timezoneToggleRef = useRef<HTMLButtonElement>(null);
  const deviceTimezone = detectedTimeZone();
  const now = new Date();
  const candidateTimezone = timezone.trim();
  const previewTimezone = isValidTimeZone(candidateTimezone)
    ? candidateTimezone
    : user.timezone;
  const timezoneDescriptionIds = [
    ACCOUNT_TIMEZONE_HELP_ID,
    ACCOUNT_TIMEZONE_PREVIEW_ID,
    error ? ACCOUNT_TIMEZONE_ERROR_ID : "",
  ].filter(Boolean).join(" ");
  const accountInitial = user.email.trim().charAt(0).toUpperCase() || "M";

  useEffect(() => {
    setTimezone(user.timezone);
    setError("");
  }, [user.timezone]);

  useEffect(() => {
    if (submittedTimezone !== user.timezone) return;
    setSubmittedTimezone(null);
    setEditingTimezone(false);
    setStatusMessage("기준 시간대를 저장했습니다.");
    window.requestAnimationFrame(() => {
      timezoneToggleRef.current?.focus({ preventScroll: true });
    });
  }, [submittedTimezone, user.timezone]);

  function closeTimezoneEditor() {
    setTimezone(user.timezone);
    setEditingTimezone(false);
    setError("");
    setStatusMessage("");
    setSubmittedTimezone(null);
    window.requestAnimationFrame(() => {
      timezoneToggleRef.current?.focus({ preventScroll: true });
    });
  }

  function chooseTimezone(nextTimezone: string) {
    setTimezone(nextTimezone);
    setError("");
    setStatusMessage("");
    setSubmittedTimezone(null);
  }

  return (
    <>
      <section
        className="settings-group"
        aria-labelledby="settings-account-title"
      >
        <h2 id="settings-account-title">계정</h2>
        <div className="settings-list">
          <div className="settings-row settings-account-row">
            <span className="settings-account-avatar" aria-hidden="true">
              {accountInitial}
            </span>
            <span className="settings-row-copy">
              <strong>{user.email}</strong>
              <small>로그인 계정</small>
            </span>
            <button
              className="settings-inline-button settings-logout-button"
              type="button"
              disabled={logoutDisabled}
              onClick={onLogout}
            >
              로그아웃
            </button>
          </div>
        </div>
      </section>

      <section
        className="settings-group"
        aria-labelledby="timezone-settings-title"
      >
        <h2 id="timezone-settings-title">날짜 및 시간</h2>
        <div className="settings-list">
          <div className="settings-row timezone-summary-row">
            <span className="settings-row-copy">
              <strong>시간대</strong>
              <small id={ACCOUNT_TIMEZONE_HELP_ID}>
                할 일과 집중 기록이 어느 날짜에 표시될지 정합니다.
              </small>
            </span>
            <span className="timezone-summary-actions">
              <span className="timezone-current-value">
                {formattedTimeZone(user.timezone, now)}
              </span>
              <button
                ref={timezoneToggleRef}
                className="settings-inline-button"
                type="button"
                aria-expanded={editingTimezone}
                aria-controls={ACCOUNT_TIMEZONE_EDITOR_ID}
                disabled={busy}
                onClick={() => {
                  if (editingTimezone) {
                    closeTimezoneEditor();
                  } else {
                    setEditingTimezone(true);
                    setStatusMessage("");
                  }
                }}
              >
                {editingTimezone ? "닫기" : "변경"}
              </button>
            </span>
          </div>

          {editingTimezone ? (
            <div className="settings-editor-row">
              <form
                id={ACCOUNT_TIMEZONE_EDITOR_ID}
                className="account-form"
                aria-busy={busy}
                onSubmit={async (event) => {
                  event.preventDefault();
                  const nextTimezone = timezone.trim();
                  if (!isValidTimeZone(nextTimezone)) {
                    setError("도시 기반 시간대를 입력해 주세요. 예: Asia/Seoul");
                    setStatusMessage("");
                    return;
                  }
                  setError("");
                  setStatusMessage("");
                  setSubmittedTimezone(nextTimezone);
                  await onUpdate(nextTimezone);
                }}
              >
                <fieldset className="timezone-city-picker">
                  <legend>주요 도시</legend>
                  <div className="timezone-city-grid">
                    {FEATURED_TIME_ZONES.map((featuredTimezone) => (
                      <label
                        key={featuredTimezone.value}
                        className="timezone-city-button"
                      >
                        <input
                          type="radio"
                          name="featured-timezone"
                          value={featuredTimezone.value}
                          checked={
                            candidateTimezone === featuredTimezone.value
                          }
                          disabled={busy}
                          aria-label={[
                            featuredTimezone.city,
                            featuredTimezone.region,
                            formattedTimeZoneOffset(featuredTimezone.value, now),
                          ].join(", ")}
                          onChange={() => chooseTimezone(featuredTimezone.value)}
                        />
                        <span className="timezone-city-copy">
                          <strong>{featuredTimezone.city}</strong>
                          <small>{featuredTimezone.region}</small>
                        </span>
                        <span className="timezone-city-meta">
                          <span className="timezone-city-offset">
                            {formattedTimeZoneOffset(featuredTimezone.value, now)}
                          </span>
                          <span className="timezone-city-selection" aria-hidden="true">
                            ✓
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label htmlFor="account-timezone">
                  직접 입력
                  <input
                    id="account-timezone"
                    value={timezone}
                    required
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="예: Asia/Seoul"
                    aria-invalid={Boolean(error)}
                    aria-describedby={timezoneDescriptionIds}
                    onChange={(event) => chooseTimezone(event.target.value)}
                  />
                </label>
                <div
                  id={ACCOUNT_TIMEZONE_PREVIEW_ID}
                  className="timezone-editor-preview"
                >
                  <span>표시</span>
                  <strong>{formattedTimeZone(previewTimezone, now)}</strong>
                  <small>{previewTimezone}</small>
                </div>
                <button
                  className="device-timezone-button"
                  type="button"
                  disabled={busy}
                  onClick={() => chooseTimezone(deviceTimezone)}
                >
                  <span>현재 기기 시간대 사용</span>
                  <small>{deviceTimezone}</small>
                </button>
                {error ? (
                  <small
                    id={ACCOUNT_TIMEZONE_ERROR_ID}
                    className="error"
                    role="alert"
                  >
                    {error}
                  </small>
                ) : null}
                <div className="account-form-actions">
                  <button
                    className="settings-secondary-button"
                    type="button"
                    disabled={busy}
                    onClick={closeTimezoneEditor}
                  >
                    취소
                  </button>
                  <button
                    className="settings-save-button"
                    disabled={
                      busy
                      || !candidateTimezone
                      || candidateTimezone === user.timezone
                    }
                  >
                    {busy ? "저장 중…" : "저장"}
                  </button>
                </div>
              </form>
            </div>
          ) : null}
        </div>
        <p className="timezone-save-status" role="status" aria-live="polite">
          {statusMessage}
        </p>
      </section>

      <section
        className="settings-group"
        aria-labelledby="settings-info-title"
      >
        <h2 id="settings-info-title">정보</h2>
        <nav className="settings-list settings-link-list" aria-label="서비스 정보">
          <a className="settings-link-row" href="/privacy">
            <span>개인정보 처리방침</span>
            <span aria-hidden="true">›</span>
          </a>
          <a className="settings-link-row" href="/terms">
            <span>이용약관</span>
            <span aria-hidden="true">›</span>
          </a>
        </nav>
      </section>
    </>
  );
}

interface ProjectSectionProps {
  projects: Project[];
  busy: boolean;
  onUpdate(project: Project, name: string): Promise<void>;
  onDelete(project: Project): Promise<void>;
}

export function ProjectSection({
  projects,
  busy,
  onUpdate,
  onDelete,
}: ProjectSectionProps) {
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);

  useEffect(() => {
    if (
      editingProjectId
      && !projects.some((project) => project.id === editingProjectId)
    ) {
      setEditingProjectId(null);
    }
  }, [editingProjectId, projects]);

  return (
    <section
      className="settings-group project-settings-card"
      aria-labelledby="projects-title"
    >
      <div className="project-settings-heading">
        <h2 id="projects-title">프로젝트</h2>
        <span
          className="project-count"
          aria-label={`프로젝트 ${projects.length}개`}
        >
          {projects.length}개
        </span>
      </div>

      {projects.length === 0 ? (
        <div className="settings-list project-settings-empty">
          <strong>프로젝트가 없습니다</strong>
          <p>오늘 화면에서 새 프로젝트를 추가할 수 있습니다.</p>
        </div>
      ) : (
        <ul className="settings-list project-settings-list">
          {projects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              busy={busy}
              editing={editingProjectId === project.id}
              onEdit={() => setEditingProjectId(project.id)}
              onCancel={() => setEditingProjectId(null)}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ProjectRow({
  project,
  busy,
  editing,
  onEdit,
  onCancel,
  onUpdate,
  onDelete,
}: {
  project: Project;
  busy: boolean;
  editing: boolean;
  onEdit(): void;
  onCancel(): void;
  onUpdate(project: Project, name: string): Promise<void>;
  onDelete(project: Project): Promise<void>;
}) {
  const [name, setName] = useState(project.name);
  const [submittedName, setSubmittedName] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const editorId = `project-editor-${project.id}`;
  const menuId = `project-menu-${project.id}`;

  useEffect(() => setName(project.name), [project.name]);

  useEffect(() => {
    if (!menuOpen) return;
    function dismissMenu(event: PointerEvent) {
      if (
        event.target instanceof Node
        && !menuRef.current?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    }
    function closeMenuWithKeyboard(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuButtonRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", dismissMenu);
    document.addEventListener("keydown", closeMenuWithKeyboard);
    return () => {
      document.removeEventListener("pointerdown", dismissMenu);
      document.removeEventListener("keydown", closeMenuWithKeyboard);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!editing) {
      if (submittedName) setSubmittedName(null);
      return;
    }
    if (submittedName !== project.name) return;
    setSubmittedName(null);
    onCancel();
    window.requestAnimationFrame(() => {
      menuButtonRef.current?.focus({ preventScroll: true });
    });
  }, [editing, onCancel, project.name, submittedName]);

  function cancelEditing() {
    setName(project.name);
    setSubmittedName(null);
    onCancel();
    window.requestAnimationFrame(() => {
      menuButtonRef.current?.focus({ preventScroll: true });
    });
  }

  return (
    <li className={editing ? "is-editing" : undefined}>
      {editing ? (
        <form
          id={editorId}
          className="project-edit-form"
          aria-busy={busy}
          onSubmit={async (event) => {
            event.preventDefault();
            const nextName = name.trim();
            if (nextName && nextName !== project.name) {
              setSubmittedName(nextName);
              await onUpdate(project, nextName);
            }
          }}
        >
          <label htmlFor={`project-${project.id}`}>
            <span>프로젝트 이름</span>
            <input
              id={`project-${project.id}`}
              maxLength={100}
              required
              autoFocus
              disabled={busy}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSubmittedName(null);
              }}
            />
          </label>
          <div className="project-edit-actions">
            <button
              className="settings-secondary-button"
              type="button"
              disabled={busy}
              onClick={cancelEditing}
            >
              취소
            </button>
            <button
              className="settings-save-button"
              disabled={
                busy
                || !name.trim()
                || name.trim() === project.name
              }
            >
              {busy ? "저장 중…" : "저장"}
            </button>
          </div>
        </form>
      ) : (
        <div className="project-row-overview">
          <span
            className="project-color-dot"
            style={{ backgroundColor: project.color ?? undefined }}
            aria-hidden="true"
          />
          <strong>{project.name}</strong>
          <div
            ref={menuRef}
            className="project-row-menu"
            onBlur={(event) => {
              if (
                event.relatedTarget instanceof Node
                && event.currentTarget.contains(event.relatedTarget)
              ) {
                return;
              }
              setMenuOpen(false);
            }}
          >
            <button
              ref={menuButtonRef}
              className="project-menu-button"
              type="button"
              disabled={busy}
              aria-expanded={menuOpen}
              aria-controls={menuId}
              aria-label={`${project.name} 프로젝트 메뉴`}
              onClick={() => setMenuOpen((current) => !current)}
            >
              <span aria-hidden="true">…</span>
            </button>
            {menuOpen ? (
              <div
                id={menuId}
                className="project-menu-popover"
                role="group"
                aria-label={`${project.name} 프로젝트 작업`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit();
                  }}
                >
                  이름 변경
                </button>
                <button
                  className="is-danger"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    menuButtonRef.current?.focus({ preventScroll: true });
                    setMenuOpen(false);
                    void onDelete(project);
                  }}
                >
                  삭제
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </li>
  );
}
