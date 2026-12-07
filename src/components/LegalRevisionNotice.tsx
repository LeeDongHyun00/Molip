import { useId } from "react";

import { useI18n } from "../i18n";
import {
  currentLegalRevisionNotice,
  type LegalRevisionNotice,
} from "../legalRevisionNotice";

function NoticeLink({
  href,
  label,
}: {
  href: "/privacy" | "/terms" | "/support";
  label: string;
}) {
  const { t } = useI18n();
  // A new tab keeps the sign-in flow or the workspace where the user left it.
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("{label}, 새 탭에서 열림", { label })}
    >
      {label}
    </a>
  );
}

// Draft legal notice copy: owner review required before the notice release.
// Every statement repeats the revised privacy policy and terms: daily
// encrypted database backups on GitHub deleted after 7 days, deleted data
// left in earlier backups for up to 7 days, error reports sent to Sentry only
// when an error occurs, and aggregate figures that identify no one. GitHub
// and Sentry are named with their regions because a new transfer abroad is
// the part of the revision users most need to see; backups stay on GitHub
// whichever repository runs them.

// The terms promise the reason for a revision along with its effective date.
function LegalRevisionReason() {
  const { t } = useI18n();
  return (
    <p className="legal-revision-reason">
      {t(
        "데이터 손실과 오류에 대비해 서비스를 안정적으로 운영하기 위한 개정입니다.",
      )}
    </p>
  );
}

function LegalRevisionChanges() {
  const { t } = useI18n();
  return (
    <ul className="legal-revision-changes">
      <li>
        {t(
          "데이터베이스 전체를 매일 암호화해 GitHub(미국 등)에 백업하고, 각 백업 사본은 생성일로부터 7일 뒤 자동으로 삭제합니다.",
        )}
      </li>
      <li>
        {t(
          "계정이나 데이터를 삭제해도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.",
        )}
      </li>
      <li>
        {t(
          "오류가 발생한 경우에만 이메일과 식별자를 제거한 오류 정보와 브라우저·기기 정보를 Sentry(미국)로 보냅니다. 전송 과정에서 IP 주소가 확인될 수 있습니다.",
        )}
      </li>
      <li>
        {t(
          "이미 저장된 정보로 개인을 식별할 수 없는 집계 수치만 산출하며, 이를 위해 정보를 추가로 수집하지 않습니다.",
        )}
      </li>
    </ul>
  );
}

/** Announces a scheduled revision on the sign-in and workspace screens. */
export function LegalRevisionBanner({
  notice = currentLegalRevisionNotice(),
}: {
  notice?: LegalRevisionNotice;
}) {
  const { t } = useI18n();
  const titleId = useId();
  if (notice.status !== "announced") return null;
  return (
    <section className="legal-revision-notice" aria-labelledby={titleId}>
      <h2 id={titleId}>
        {t("이용약관과 개인정보 처리방침이 {date}부터 바뀝니다", {
          date: notice.effectiveDate,
        })}
      </h2>
      <LegalRevisionReason />
      <details>
        <summary>{t("바뀌는 내용 보기")}</summary>
        <LegalRevisionChanges />
      </details>
      <p>
        {t(
          "개정 내용에 동의하지 않으면 시행일 전에 설정에서 계정을 삭제할 수 있습니다.",
        )}
      </p>
      <p className="legal-revision-links">
        <NoticeLink href="/privacy" label={t("개인정보 처리방침")} />
        <NoticeLink href="/terms" label={t("이용약관")} />
        <NoticeLink href="/support" label={t("고객지원")} />
      </p>
    </section>
  );
}

/** Tells users on the consent gate what the revision now in force changed. */
export function LegalRevisionSummary({
  notice = currentLegalRevisionNotice(),
}: {
  notice?: LegalRevisionNotice;
}) {
  const { t } = useI18n();
  const titleId = useId();
  if (notice.status !== "effective") return null;
  return (
    <section className="legal-revision-summary" aria-labelledby={titleId}>
      <h2 id={titleId}>
        {t("{date}부터 바뀐 내용", { date: notice.effectiveDate })}
      </h2>
      <LegalRevisionReason />
      <LegalRevisionChanges />
    </section>
  );
}
