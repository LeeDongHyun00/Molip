import { useI18n } from "../i18n";
import { currentLegalVersion } from "../legal";

// The privacy policy and terms in force at this legal version say the operator
// makes no database backups, so the deletion dialogs must not say that deleted
// data stays in backup copies. Backups start with the revision after it: once
// `currentLegalVersion` moves past this date, the dialogs mention them with no
// further code change.
export const LAST_LEGAL_VERSION_WITHOUT_BACKUPS = "2026-08-02";

/** Whether the account deletion dialogs mention backup copies at `legalVersion`. */
export function accountDeletionMentionsBackups(
  legalVersion: string = currentLegalVersion,
): boolean {
  // Legal versions are effective dates, and ISO dates order correctly as
  // strings.
  return legalVersion > LAST_LEGAL_VERSION_WITHOUT_BACKUPS;
}

/**
 * What deleting the account does to stored data, shared by the settings
 * dialog and the consent gate so both follow the legal version in force.
 * `legalVersion` defaults to that version; tests pass others.
 */
export function AccountDeletionRetention({
  legalVersion,
}: {
  legalVersion?: string;
}) {
  const { t } = useI18n();
  return (
    <>
      {t("운영 데이터베이스의 계정 데이터는 즉시 삭제되어 되돌릴 수 없습니다.")}
      {accountDeletionMentionsBackups(legalVersion) ? (
        <>
          {" "}
          {t(
            "암호화된 백업 사본에는 최대 7일 동안 남아 있다가 자동으로 삭제됩니다.",
          )}
        </>
      ) : null}
    </>
  );
}
