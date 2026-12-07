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
// The facts stay within the approved summary of the revision (encrypted
// database backups kept for 7 days, deleted data left in backups for up to
// 7 days, error reports sent to Sentry, aggregate statistics that identify
// no one). The backup location is left out on purpose because it may move.
function LegalRevisionChanges() {
  const { t } = useI18n();
  return (
    <ul className="legal-revision-changes">
      <li>
        {t(
          "데이터베이스를 암호화해 백업하고, 각 백업 사본은 7일 동안 보관합니다.",
        )}
      </li>
      <li>
        {t(
          "삭제한 데이터도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.",
        )}
      </li>
      <li>{t("오류가 발생하면 오류 정보를 Sentry로 보냅니다.")}</li>
      <li>{t("개인을 식별할 수 없는 집계 통계를 산출합니다.")}</li>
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
      <LegalRevisionChanges />
    </section>
  );
}
