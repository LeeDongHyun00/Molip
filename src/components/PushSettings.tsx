import { useEffect, useRef, useState } from "react";

import { api, type PushSettings as AccountPushSettings } from "../api";
import { useI18n } from "../i18n";
import {
  disablePush,
  enablePush,
  onPushDeviceChange,
  pushSupport,
  readPushDevice,
  type PushSupport,
} from "../push";

const SECTION_TITLE_ID = "settings-push-title";
const DEVICE_STATE_ID = "settings-push-device-state";
const DEVICE_HELP_ID = "settings-push-device-help";
const DEVICE_NOTE_ID = "settings-push-device-note";
const TASK_TITLE_LABEL_ID = "settings-push-task-title-label";
const TASK_TITLE_HELP_ID = "settings-push-task-title-help";

/**
 * Settings → 할 일 알림. App renders it only while /health reports
 * push_reminders. On mount it reads the account setting and the VAPID key
 * once; the browser is asked for permission, and the worker registered, only
 * from the "알림 켜기" click.
 */
export function PushSettings({ userId }: { userId: string }) {
  const { t } = useI18n();
  const [settings, setSettings] = useState<AccountPushSettings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [support, setSupport] = useState<PushSupport>(() => pushSupport());
  const [subscribed, setSubscribed] = useState(false);
  const [pending, setPending] = useState<"enable" | "disable" | null>(null);
  const [savingTitle, setSavingTitle] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  // Bumped when the start-up refresh clears this device, so the state below
  // is read again instead of still saying it receives reminders.
  const [deviceRevision, setDeviceRevision] = useState(0);
  const ownerRef = useRef(userId);
  ownerRef.current = userId;
  const vapidPublicKey = settings?.vapid_public_key ?? null;

  useEffect(() => {
    let active = true;
    setSettings(null);
    setLoadFailed(false);
    api.pushSettings({ expectedOwnerId: userId }).then(
      (value) => {
        if (active) setSettings(value);
      },
      () => {
        if (active) setLoadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(
    () => onPushDeviceChange(() => setDeviceRevision((value) => value + 1)),
    [],
  );

  useEffect(() => {
    let active = true;
    readPushDevice(vapidPublicKey).then(
      (device) => {
        if (!active) return;
        setSupport(device.support);
        setSubscribed(device.subscribed);
      },
      () => {
        if (active) setSubscribed(false);
      },
    );
    return () => {
      active = false;
    };
  }, [vapidPublicKey, userId, deviceRevision]);

  const isCurrentOwner = (ownerId: string) => ownerRef.current === ownerId;

  function enable() {
    if (!settings || pending) return;
    const ownerId = userId;
    setPending("enable");
    setStatus("");
    setError("");
    // enablePush asks for permission before it awaits anything, so the
    // prompt stays inside this click as Safari requires.
    enablePush(ownerId, settings.vapid_public_key).then(
      (result) => {
        if (!isCurrentOwner(ownerId)) return;
        setSupport(pushSupport());
        setSubscribed(result === "subscribed");
        if (result === "subscribed") {
          setStatus(t("이 기기에서 알림을 받고 있어요"));
        }
      },
      () => {
        if (isCurrentOwner(ownerId)) {
          setError(t("알림을 켜지 못했습니다. 잠시 후 다시 시도해 주세요."));
        }
      },
    ).finally(() => {
      if (isCurrentOwner(ownerId)) setPending(null);
    });
  }

  function disable() {
    if (pending) return;
    const ownerId = userId;
    setPending("disable");
    setStatus("");
    setError("");
    disablePush(ownerId).then(
      () => {
        if (!isCurrentOwner(ownerId)) return;
        setSubscribed(false);
        setStatus(t("이 기기에서는 알림이 꺼져 있어요"));
      },
      () => {
        if (isCurrentOwner(ownerId)) setError(t("알림을 끄지 못했습니다."));
      },
    ).finally(() => {
      if (isCurrentOwner(ownerId)) setPending(null);
    });
  }

  function toggleTaskTitle() {
    if (!settings || savingTitle) return;
    const ownerId = userId;
    const previous = settings.show_task_title;
    setSettings({ ...settings, show_task_title: !previous });
    setSavingTitle(true);
    setError("");
    api.updatePushSettings(
      { show_task_title: !previous },
      { expectedOwnerId: ownerId },
    ).then(
      (value) => {
        if (isCurrentOwner(ownerId)) setSettings(value);
      },
      () => {
        if (!isCurrentOwner(ownerId)) return;
        setSettings((current) =>
          current ? { ...current, show_task_title: previous } : current
        );
        setError(t("알림 설정을 저장하지 못했습니다."));
      },
    ).finally(() => {
      if (isCurrentOwner(ownerId)) setSavingTitle(false);
    });
  }

  const deviceNote = support === "unsupported"
    ? t("이 브라우저는 웹 알림을 지원하지 않아요")
    : support === "ios-install"
      ? t(
        "iPhone과 iPad에서는 Safari 공유 메뉴의 '홈 화면에 추가'로 설치한 뒤 알림을 켤 수 있어요",
      )
      : support === "denied"
        ? t(
          "브라우저에서 이 사이트의 알림이 차단되어 있어요. 브라우저 설정에서 허용한 뒤 다시 눌러 주세요.",
        )
        : "";
  // A blocked site can be allowed in the browser and then turned on here, so
  // the button stays; without Web Push there is nothing it could do.
  const canEnable = settings !== null
    && support !== "unsupported"
    && support !== "ios-install";
  const errorText = error || (loadFailed ? t("알림 설정을 불러오지 못했습니다.") : "");

  return (
    <section
      className="settings-group settings-push"
      aria-labelledby={SECTION_TITLE_ID}
    >
      <h2 id={SECTION_TITLE_ID}>{t("할 일 알림")}</h2>
      <div className="settings-list">
        <div className="settings-row settings-push-row">
          <span className="settings-row-copy">
            <strong id={DEVICE_STATE_ID}>
              {subscribed
                ? t("이 기기에서 알림을 받고 있어요")
                : t("이 기기에서는 알림이 꺼져 있어요")}
            </strong>
            <small id={DEVICE_HELP_ID}>
              {t("알림을 켜 둔 할 일은 시작 전이나 시작 시각에 이 기기로 알려 드려요")}
            </small>
          </span>
          {subscribed ? (
            <button
              className="settings-inline-button settings-push-button"
              type="button"
              aria-describedby={DEVICE_STATE_ID}
              disabled={pending !== null}
              onClick={disable}
            >
              {t("이 기기에서 알림 끄기")}
            </button>
          ) : canEnable ? (
            <button
              className="settings-inline-button settings-push-button"
              type="button"
              aria-describedby={
                deviceNote ? `${DEVICE_HELP_ID} ${DEVICE_NOTE_ID}` : DEVICE_HELP_ID
              }
              disabled={pending !== null}
              onClick={enable}
            >
              {pending === "enable" ? t("알림을 켜는 중…") : t("알림 켜기")}
            </button>
          ) : null}
        </div>
        {settings ? (
          <div className="settings-row settings-push-row">
            <span className="settings-row-copy">
              <strong id={TASK_TITLE_LABEL_ID}>
                {t("알림에 할 일 제목 표시")}
              </strong>
              <small id={TASK_TITLE_HELP_ID}>
                {t("계정의 모든 기기에 적용돼요. 끄면 알림에 할 일 제목을 보내지 않아요")}
              </small>
            </span>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-checked={settings.show_task_title}
              aria-labelledby={TASK_TITLE_LABEL_ID}
              aria-describedby={TASK_TITLE_HELP_ID}
              disabled={savingTitle}
              onClick={toggleTaskTitle}
            >
              <span className="settings-switch-track" aria-hidden="true">
                <span />
              </span>
            </button>
          </div>
        ) : null}
      </div>
      <p id={DEVICE_NOTE_ID} className="settings-push-note" aria-live="polite">
        {deviceNote}
      </p>
      <p className="settings-push-privacy">
        {t(
          "알림은 암호화되어 브라우저가 쓰는 푸시 서비스(Google, Apple, Mozilla, Microsoft 중 하나)를 거쳐 전달돼요",
        )}{" "}
        <a href="/privacy" target="_blank" rel="noreferrer">
          {t("개인정보 처리방침")}
        </a>
      </p>
      <p
        className="settings-connection-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {status}
      </p>
      {errorText ? (
        <p className="settings-connection-error" role="alert">
          {errorText}
        </p>
      ) : null}
    </section>
  );
}
