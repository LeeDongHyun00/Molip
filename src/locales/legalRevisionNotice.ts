import type { MessageSegment } from "./types";

// Copy for the legal-revision notice and the consent gate's deletion path.
//
// DRAFT, OWNER REVIEW REQUIRED: the four change statements, the banner title,
// the "see what is changing" label, the deletion guidance and the effective
// summary title are a draft of a legal notice. The owner must review them in
// all four languages before the notice release. Their facts must not go
// beyond the approved summary of the revision: encrypted database backups
// kept for 7 days, deleted data remaining in backups for up to 7 days, error
// reports sent to Sentry, and aggregate statistics that identify no one. The
// backup location is left out on purpose because it may move.
export const legalRevisionNoticeMessages: MessageSegment = {
  en: {
    "데이터베이스를 암호화해 백업하고, 각 백업 사본은 7일 동안 보관합니다.":
      "We back up the database in encrypted form and keep each backup copy for 7 days.",
    "삭제한 데이터도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.":
      "Data you delete may remain for up to 7 days in backup copies made before the deletion.",
    "오류가 발생하면 오류 정보를 Sentry로 보냅니다.":
      "When an error occurs, we send error information to Sentry.",
    "개인을 식별할 수 없는 집계 통계를 산출합니다.":
      "We produce aggregate statistics that cannot identify individuals.",
    "이용약관과 개인정보 처리방침이 {date}부터 바뀝니다":
      "Our Terms of Service and Privacy Policy change on {date}",
    "바뀌는 내용 보기": "See what is changing",
    "개정 내용에 동의하지 않으면 시행일 전에 설정에서 계정을 삭제할 수 있습니다.":
      "If you do not agree to the changes, you can delete your account in Settings before the effective date.",
    "{date}부터 바뀐 내용": "What changed on {date}",
    "고객지원": "Support",
    "동의하지 않고 계정 삭제": "Decline and delete account",
  },
  ja: {
    "데이터베이스를 암호화해 백업하고, 각 백업 사본은 7일 동안 보관합니다.":
      "データベースを暗号化してバックアップし、各バックアップのコピーを7日間保管します。",
    "삭제한 데이터도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.":
      "削除したデータも、削除前に作成したバックアップのコピーには最大7日間残ることがあります。",
    "오류가 발생하면 오류 정보를 Sentry로 보냅니다.":
      "エラーが発生すると、エラー情報をSentryに送信します。",
    "개인을 식별할 수 없는 집계 통계를 산출합니다.":
      "個人を識別できない集計統計を算出します。",
    "이용약관과 개인정보 처리방침이 {date}부터 바뀝니다":
      "{date}から利用規約とプライバシーポリシーが変わります",
    "바뀌는 내용 보기": "変更内容を見る",
    "개정 내용에 동의하지 않으면 시행일 전에 설정에서 계정을 삭제할 수 있습니다.":
      "改定内容に同意しない場合は、施行日の前に設定からアカウントを削除できます。",
    "{date}부터 바뀐 내용": "{date}からの変更内容",
    "고객지원": "サポート",
    "동의하지 않고 계정 삭제": "同意せずにアカウントを削除",
  },
  "zh-CN": {
    "데이터베이스를 암호화해 백업하고, 각 백업 사본은 7일 동안 보관합니다.":
      "我们会对数据库进行加密备份，每份备份副本保存7天。",
    "삭제한 데이터도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.":
      "您删除的数据可能会在删除前创建的备份副本中保留最多7天。",
    "오류가 발생하면 오류 정보를 Sentry로 보냅니다.":
      "发生错误时，我们会将错误信息发送至Sentry。",
    "개인을 식별할 수 없는 집계 통계를 산출합니다.":
      "我们会生成无法识别个人身份的汇总统计数据。",
    "이용약관과 개인정보 처리방침이 {date}부터 바뀝니다":
      "服务条款和隐私政策将于{date}起变更",
    "바뀌는 내용 보기": "查看变更内容",
    "개정 내용에 동의하지 않으면 시행일 전에 설정에서 계정을 삭제할 수 있습니다.":
      "如果您不同意这些变更，可以在生效日期前在设置中删除账户。",
    "{date}부터 바뀐 내용": "自{date}起的变更内容",
    "고객지원": "支持",
    "동의하지 않고 계정 삭제": "不同意并删除账户",
  },
};
