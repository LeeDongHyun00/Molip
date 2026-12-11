import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  type Project,
  type User,
} from "../api";
import { isValidTimeZone } from "../domain.js";
import { useFeatureFlags } from "../featureFlags";
import {
  intlLocale,
  supportedLocales,
  translate as t,
  useI18n,
} from "../i18n";
import type { SupportedLocale } from "../locales/types";
import { dateTimeFormat } from "../intlCache.js";
import {
  TEXT_LIMITS,
  characterCount,
} from "../../supabase/functions/_shared/data-contract";
import { AccountDeletionRetention } from "./AccountDeletionRetention";
import { PushSettings } from "./PushSettings";

const ACCOUNT_TIMEZONE_EDITOR_ID = "account-timezone-editor";
const ACCOUNT_TIMEZONE_HELP_ID = "account-timezone-help";
const ACCOUNT_TIMEZONE_PREVIEW_ID = "account-timezone-preview";
const ACCOUNT_TIMEZONE_ERROR_ID = "account-timezone-error";
const DELETE_ACCOUNT_TITLE_ID = "delete-account-title";
const DELETE_ACCOUNT_DESCRIPTION_ID = "delete-account-description";
const DELETE_ACCOUNT_FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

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

type LocalePersistence = "account" | "device" | "failed";

const NATIVE_LANGUAGE_DESCRIPTIONS: Record<SupportedLocale, string> = {
  ko: "앱의 메뉴, 날짜 및 안내 문구에 사용합니다.",
  en: "Used for menus, dates, and guidance throughout the app.",
  ja: "アプリ内のメニュー、日付、案内文に使用します。",
  "zh-CN": "用于应用中的菜单、日期和提示文字。",
};

function detectedTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function timeZonePart(
  timeZone: string,
  date: Date,
  timeZoneName: "longGeneric" | "longOffset",
) {
  return dateTimeFormat(intlLocale(), {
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
  onLocaleChange,
  onDeleteAccount,
  onDisconnectGpt,
  onLogout,
  logoutDisabled,
}: {
  user: User;
  busy: boolean;
  onUpdate(timezone: string): Promise<void>;
  onLocaleChange(locale: SupportedLocale): Promise<LocalePersistence>;
  onDeleteAccount(): Promise<boolean>;
  onDisconnectGpt(): Promise<void>;
  onLogout(): void;
  logoutDisabled: boolean;
}) {
  const { locale, setLocale } = useI18n();
  const { pushReminders } = useFeatureFlags();
  const [timezone, setTimezone] = useState(user.timezone);
  const [editingTimezone, setEditingTimezone] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [submittedTimezone, setSubmittedTimezone] = useState<string | null>(null);
  const [submittedLocale, setSubmittedLocale] = useState<SupportedLocale | null>(
    null,
  );
  const [languageStatus, setLanguageStatus] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [disconnectingGpt, setDisconnectingGpt] = useState(false);
  const [gptDisconnectStatus, setGptDisconnectStatus] = useState("");
  const [gptDisconnectError, setGptDisconnectError] = useState("");
  const timezoneToggleRef = useRef<HTMLButtonElement>(null);
  const languageOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const languageRequestRef = useRef(0);
  const gptDisconnectRequestRef = useRef(0);
  const currentUserIdRef = useRef(user.id);
  currentUserIdRef.current = user.id;
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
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
    setStatusMessage(t("기준 시간대를 저장했습니다."));
    window.requestAnimationFrame(() => {
      timezoneToggleRef.current?.focus({ preventScroll: true });
    });
  }, [submittedTimezone, user.timezone]);

  useEffect(() => {
    languageRequestRef.current += 1;
    gptDisconnectRequestRef.current += 1;
    setSubmittedLocale(null);
    setLanguageStatus("");
    setDisconnectingGpt(false);
    setGptDisconnectStatus("");
    setGptDisconnectError("");
  }, [user.id]);

  useEffect(() => {
    if (!deleteDialogOpen) return;
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const focusFrame = window.requestAnimationFrame(() => {
      deleteCancelRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      if (dialog.open) dialog.close();
    };
  }, [deleteDialogOpen]);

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

  async function chooseLocale(nextLocale: SupportedLocale) {
    if (locale === nextLocale || busy) return;
    const requestNumber = ++languageRequestRef.current;
    const ownerId = user.id;
    const previousLocale = locale;
    setLanguageStatus("");
    setSubmittedLocale(nextLocale);
    setLocale(nextLocale);
    const persistence = await onLocaleChange(nextLocale);
    if (
      languageRequestRef.current !== requestNumber
      || currentUserIdRef.current !== ownerId
    ) {
      return;
    }
    if (persistence !== "failed") {
      setSubmittedLocale(null);
      setLanguageStatus(t(
        persistence === "account"
          ? "표시 언어를 저장했습니다."
          : "표시 언어를 이 기기에 저장했습니다.",
      ));
      return;
    }
    if (
      languageRequestRef.current === requestNumber
      && currentUserIdRef.current === ownerId
    ) {
      setSubmittedLocale(null);
      setLocale(previousLocale);
    }
  }

  function closeDeleteDialog() {
    setDeleteDialogOpen(false);
    setDeleteConfirmation("");
    window.requestAnimationFrame(() => {
      deleteTriggerRef.current?.focus({ preventScroll: true });
    });
  }

  async function disconnectGpt() {
    if (busy || disconnectingGpt) return;
    const requestNumber = ++gptDisconnectRequestRef.current;
    const ownerId = user.id;
    setDisconnectingGpt(true);
    setGptDisconnectStatus("");
    setGptDisconnectError("");
    try {
      await onDisconnectGpt();
      if (
        gptDisconnectRequestRef.current !== requestNumber
        || currentUserIdRef.current !== ownerId
      ) {
        return;
      }
      setGptDisconnectStatus(t("GPT 연결을 해제했습니다."));
    } catch (nextError) {
      if (
        gptDisconnectRequestRef.current !== requestNumber
        || currentUserIdRef.current !== ownerId
      ) {
        return;
      }
      setGptDisconnectError(
        nextError instanceof Error
          ? nextError.message
          : t("GPT 연결을 해제하지 못했습니다. 다시 시도해 주세요."),
      );
    } finally {
      if (
        gptDisconnectRequestRef.current === requestNumber
        && currentUserIdRef.current === ownerId
      ) {
        setDisconnectingGpt(false);
      }
    }
  }

  function keepDeleteDialogFocus(
    event: ReactKeyboardEvent<HTMLDialogElement>,
  ) {
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        DELETE_ACCOUNT_FOCUSABLE_SELECTOR,
      ),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus({ preventScroll: true });
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const activeElement = document.activeElement;
    if (
      event.shiftKey
      && (activeElement === first || !dialog.contains(activeElement))
    ) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (
      !event.shiftKey
      && (activeElement === last || !dialog.contains(activeElement))
    ) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  return (
    <>
      <section
        className="settings-group"
        aria-labelledby="settings-account-title"
      >
        <h2 id="settings-account-title">{t("계정")}</h2>
        <div className="settings-list">
          <div className="settings-row settings-account-row">
            <span className="settings-account-avatar" aria-hidden="true">
              {accountInitial}
            </span>
            <span className="settings-row-copy">
              <strong>{user.email}</strong>
              <small>{t("로그인 계정")}</small>
            </span>
            <button
              className="settings-inline-button settings-logout-button"
              type="button"
              disabled={logoutDisabled}
              onClick={onLogout}
            >
              {t("로그아웃")}
            </button>
          </div>
        </div>
      </section>

      <section
        className="settings-group"
        aria-labelledby="language-settings-title"
      >
        <h2 id="language-settings-title">{t("언어")}</h2>
        <div
          className="settings-list language-picker"
          role="radiogroup"
          aria-label={t("표시 언어")}
        >
          {supportedLocales.map((option, optionIndex) => {
            const selected = locale === option.value;
            const pending = submittedLocale === option.value;
            // Each option describes itself in its own language, except Korean
            // on a translated screen: a Korean sentence there reads as a
            // missing translation, so that row uses the screen's language.
            const descriptionLocale = option.value === "ko" ? locale : option.value;
            return (
              <button
                key={option.value}
                ref={(element) => {
                  languageOptionRefs.current[optionIndex] = element;
                }}
                className={`settings-row language-option${
                  selected ? " is-selected" : ""
                }`}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                disabled={busy}
                onClick={() => void chooseLocale(option.value)}
                onKeyDown={(event) => {
                  const lastIndex = supportedLocales.length - 1;
                  let nextIndex: number | null = null;
                  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                    nextIndex = optionIndex === lastIndex ? 0 : optionIndex + 1;
                  } else if (
                    event.key === "ArrowLeft"
                    || event.key === "ArrowUp"
                  ) {
                    nextIndex = optionIndex === 0 ? lastIndex : optionIndex - 1;
                  } else if (event.key === "Home") {
                    nextIndex = 0;
                  } else if (event.key === "End") {
                    nextIndex = lastIndex;
                  }
                  if (nextIndex === null) return;
                  event.preventDefault();
                  languageOptionRefs.current[nextIndex]?.focus();
                  void chooseLocale(supportedLocales[nextIndex].value);
                }}
              >
                <span className="settings-row-copy">
                  <strong lang={option.value}>{option.label}</strong>
                  <small lang={descriptionLocale}>
                    {NATIVE_LANGUAGE_DESCRIPTIONS[descriptionLocale]}
                  </small>
                </span>
                <span
                  className="language-option-status"
                  aria-hidden="true"
                >
                  {pending ? "…" : selected ? "✓" : ""}
                </span>
              </button>
            );
          })}
        </div>
        <p
          className="timezone-save-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {submittedLocale ? t("표시 언어 저장 중…") : languageStatus}
        </p>
      </section>

      <section
        className="settings-group"
        aria-labelledby="timezone-settings-title"
      >
        <h2 id="timezone-settings-title">{t("날짜 및 시간")}</h2>
        <div className="settings-list">
          <div className="settings-row timezone-summary-row">
            <span className="settings-row-copy">
              <strong>{t("시간대")}</strong>
              <small id={ACCOUNT_TIMEZONE_HELP_ID}>
                {t("할 일과 집중 기록이 어느 날짜에 표시될지 정합니다.")}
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
                {editingTimezone ? t("닫기") : t("변경")}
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
                    setError(t("도시 기반 시간대를 입력해 주세요. 예: Asia/Seoul"));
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
                  <legend>{t("주요 도시")}</legend>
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
                            t(featuredTimezone.city),
                            t(featuredTimezone.region),
                            formattedTimeZoneOffset(featuredTimezone.value, now),
                          ].join(", ")}
                          onChange={() => chooseTimezone(featuredTimezone.value)}
                        />
                        <span className="timezone-city-copy">
                          <strong>{t(featuredTimezone.city)}</strong>
                          <small>{t(featuredTimezone.region)}</small>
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
                  {t("직접 입력")}
                  <input
                    id="account-timezone"
                    value={timezone}
                    required
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t("예: Asia/Seoul")}
                    aria-invalid={Boolean(error)}
                    aria-describedby={timezoneDescriptionIds}
                    onChange={(event) => chooseTimezone(event.target.value)}
                  />
                </label>
                <div
                  id={ACCOUNT_TIMEZONE_PREVIEW_ID}
                  className="timezone-editor-preview"
                >
                  <span>{t("표시")}</span>
                  <strong>{formattedTimeZone(previewTimezone, now)}</strong>
                  <small>{previewTimezone}</small>
                </div>
                <button
                  className="device-timezone-button"
                  type="button"
                  disabled={busy}
                  onClick={() => chooseTimezone(deviceTimezone)}
                >
                  <span>{t("현재 기기 시간대 사용")}</span>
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
                    {t("취소")}
                  </button>
                  <button
                    className="settings-save-button"
                    disabled={
                      busy
                      || !candidateTimezone
                      || candidateTimezone === user.timezone
                    }
                  >
                    {busy ? t("저장 중…") : t("저장")}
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

      {pushReminders ? <PushSettings userId={user.id} /> : null}

      <section
        className="settings-group"
        aria-labelledby="settings-info-title"
      >
        <h2 id="settings-info-title">{t("정보")}</h2>
        <nav
          className="settings-list settings-link-list"
          aria-label={t("서비스 정보")}
        >
          <a className="settings-link-row" href="/privacy">
            <span>{t("개인정보 처리방침")}</span>
            <span aria-hidden="true">›</span>
          </a>
          <a className="settings-link-row" href="/terms">
            <span>{t("이용약관")}</span>
            <span aria-hidden="true">›</span>
          </a>
          <a className="settings-link-row" href="/support">
            <span>{t("고객지원")}</span>
            <span aria-hidden="true">›</span>
          </a>
        </nav>
      </section>

      <section
        className="settings-group"
        aria-labelledby="settings-gpt-connection-title"
      >
        <h2 id="settings-gpt-connection-title">{t("GPT 연결")}</h2>
        <div className="settings-list">
          <div className="settings-row">
            {/* GPT and MCP show as coming soon, though the server routes and
                /oauth/consent still work. The privacy policy and terms name
                this button as the way to revoke an existing connection, so it
                stays. "준비 중" means coming soon here, not loading as in
                "Google 로그인 준비 중…". */}
            <span className="settings-row-copy">
              <span className="settings-row-title">
                <strong>Molip Roadmap GPT / MCP</strong>{" "}
                <span className="settings-row-badge">{t("준비 중")}</span>
              </span>
              <small id="settings-gpt-connection-description">
                {t(
                  "이미 연결했다면 GPT가 이 계정에 로드맵을 저장하는 권한을 해제할 수 있습니다.",
                )}
              </small>
            </span>
            <button
              className="settings-inline-button settings-disconnect-gpt-button"
              type="button"
              aria-describedby="settings-gpt-connection-description"
              disabled={busy || disconnectingGpt}
              onClick={() => void disconnectGpt()}
            >
              {disconnectingGpt ? t("해제 중…") : t("GPT 연결 해제")}
            </button>
          </div>
        </div>
        <p
          className="settings-connection-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {gptDisconnectStatus}
        </p>
        {gptDisconnectError ? (
          <p className="settings-connection-error" role="alert">
            {gptDisconnectError}
          </p>
        ) : null}
      </section>

      <section
        className="settings-group settings-danger-zone"
        aria-labelledby="settings-danger-title"
      >
        <h2 id="settings-danger-title">{t("계정 관리")}</h2>
        <div className="settings-list">
          <div className="settings-row">
            <span className="settings-row-copy">
              <strong>{t("계정 삭제")}</strong>
              <small>
                {t("계정과 할 일, 프로젝트, 집중 기록을 영구 삭제합니다.")}
              </small>
            </span>
            <button
              ref={deleteTriggerRef}
              className="settings-inline-button settings-delete-account-button"
              type="button"
              disabled={busy}
              onClick={() => {
                setDeleteConfirmation("");
                setDeleteDialogOpen(true);
              }}
            >
              {t("삭제")}
            </button>
          </div>
        </div>
      </section>

      {deleteDialogOpen ? (
        <dialog
          ref={deleteDialogRef}
          className="settings-confirm-dialog"
          aria-modal="true"
          aria-labelledby={DELETE_ACCOUNT_TITLE_ID}
          aria-describedby={DELETE_ACCOUNT_DESCRIPTION_ID}
          aria-busy={busy}
          tabIndex={-1}
          onKeyDown={keepDeleteDialogFocus}
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) closeDeleteDialog();
          }}
        >
          <h2 id={DELETE_ACCOUNT_TITLE_ID}>{t("계정을 삭제할까요?")}</h2>
          <p id={DELETE_ACCOUNT_DESCRIPTION_ID}>
            {t(
              "보안을 위해 계정 삭제는 로그인 후 10분 안에만 가능합니다. 이전에 로그인했다면 취소한 다음 로그아웃하고 다시 로그인해 주세요.",
            )}{" "}
            <AccountDeletionRetention />
          </p>
          <label htmlFor="delete-account-confirmation">
            {t("확인을 위해 로그인 이메일을 입력하세요.")}
            <input
              id="delete-account-confirmation"
              type="email"
              autoComplete="off"
              value={deleteConfirmation}
              disabled={busy}
              placeholder={user.email}
              onChange={(event) => setDeleteConfirmation(event.target.value)}
            />
          </label>
          <div className="account-form-actions">
            <button
              ref={deleteCancelRef}
              className="settings-secondary-button"
              type="button"
              autoFocus
              disabled={busy}
              onClick={closeDeleteDialog}
            >
              {t("취소")}
            </button>
            <button
              className="settings-delete-confirm-button"
              type="button"
              disabled={
                busy
                || deleteConfirmation.trim().toLowerCase()
                  !== user.email.trim().toLowerCase()
              }
              onClick={async () => {
                if (await onDeleteAccount()) closeDeleteDialog();
              }}
            >
              {busy ? t("삭제 중…") : t("계정 영구 삭제")}
            </button>
          </div>
        </dialog>
      ) : null}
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
        <h2 id="projects-title">{t("프로젝트")}</h2>
        <span
          className="project-count"
          aria-label={t("프로젝트 {count}개", { count: projects.length })}
        >
          {t("{count}개", { count: projects.length })}
        </span>
      </div>

      {projects.length === 0 ? (
        <div className="settings-list project-settings-empty">
          <strong>{t("프로젝트가 없습니다")}</strong>
          <p>{t("오늘 화면에서 새 프로젝트를 추가할 수 있습니다.")}</p>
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
  const nameCountId = `project-name-count-${project.id}`;
  // Counted like the server: trimmed, in code points. No maxLength on the
  // input, which counts UTF-16 units and would also stop a person from editing
  // a longer name stored through the API.
  const nameLength = characterCount(name.trim());
  const nameTooLong = nameLength > TEXT_LIMITS.projectName;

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
            // Enter or a script can submit past the disabled button.
            if (nextName && !nameTooLong && nextName !== project.name) {
              setSubmittedName(nextName);
              await onUpdate(project, nextName);
            }
          }}
        >
          <label htmlFor={`project-${project.id}`}>
            <span>{t("프로젝트 이름")}</span>
            <input
              id={`project-${project.id}`}
              required
              autoFocus
              disabled={busy}
              aria-describedby={nameCountId}
              aria-invalid={nameTooLong}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSubmittedName(null);
              }}
            />
          </label>
          <div className="project-edit-actions">
            <span
              id={nameCountId}
              className={`project-edit-count${nameTooLong ? " is-over-limit" : ""}`}
              aria-label={t("{count}자, 최대 {maximum}자", {
                count: nameLength,
                maximum: TEXT_LIMITS.projectName,
              })}
            >
              {nameLength}/{TEXT_LIMITS.projectName}
            </span>
            <button
              className="settings-secondary-button"
              type="button"
              disabled={busy}
              onClick={cancelEditing}
            >
              {t("취소")}
            </button>
            <button
              className="settings-save-button"
              disabled={
                busy
                || !name.trim()
                || nameTooLong
                || name.trim() === project.name
              }
            >
              {busy ? t("저장 중…") : t("저장")}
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
              aria-label={t("{name} 프로젝트 메뉴", { name: project.name })}
              onClick={() => setMenuOpen((current) => !current)}
            >
              <span aria-hidden="true">…</span>
            </button>
            {menuOpen ? (
              <div
                id={menuId}
                className="project-menu-popover"
                role="group"
                aria-label={t("{name} 프로젝트 작업", { name: project.name })}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit();
                  }}
                >
                  {t("이름 변경")}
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
                  {t("삭제")}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </li>
  );
}
