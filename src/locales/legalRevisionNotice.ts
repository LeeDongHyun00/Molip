import type { MessageSegment } from "./types";

// Copy for the legal-revision notice and the consent gate's deletion path.
//
// DRAFT, OWNER REVIEW REQUIRED: the reason, the four change statements, the
// banner title, the "see what is changing" label, the deletion guidance and
// the effective summary title are a draft of a legal notice. The owner must
// review them in all four languages before the notice release. Their facts
// must not go beyond the revised privacy policy and terms: daily encrypted
// database backups on GitHub (United States and other regions) deleted after
// 7 days, deleted data remaining in earlier backups for up to 7 days, error
// reports sent to Sentry (United States) only when an error occurs, and
// aggregate figures that identify no one.
export const legalRevisionNoticeMessages: MessageSegment = {
  en: {
    "데이터 손실과 오류에 대비해 서비스를 안정적으로 운영하기 위한 개정입니다.":
      "We are making this revision to guard against data loss and errors and keep the service running reliably.",
    "데이터베이스 전체를 매일 암호화해 GitHub(미국 등)에 백업하고, 각 백업 사본은 생성일로부터 7일 뒤 자동으로 삭제합니다.":
      "We back up the entire database every day in encrypted form on GitHub (United States and other regions) and delete each backup copy automatically 7 days after it is created.",
    "계정이나 데이터를 삭제해도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.":
      "Even after you delete your account or data, it may remain for up to 7 days in backup copies made before the deletion.",
    "오류가 발생한 경우에만 이메일과 식별자를 제거한 오류 정보와 브라우저·기기 정보를 Sentry(미국)로 보냅니다. 전송 과정에서 IP 주소가 확인될 수 있습니다.":
      "Only when an error occurs, we send error information with emails and identifiers removed, together with browser and device information, to Sentry (United States). Your IP address may be visible during transmission.",
    "이미 저장된 정보로 개인을 식별할 수 없는 집계 수치만 산출하며, 이를 위해 정보를 추가로 수집하지 않습니다.":
      "From information we already store, we produce only aggregate figures that cannot identify a person, and we collect no additional information for this.",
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
    "데이터 손실과 오류에 대비해 서비스를 안정적으로 운영하기 위한 개정입니다.":
      "データの消失やエラーに備え、サービスを安定して運営するための改定です。",
    "데이터베이스 전체를 매일 암호화해 GitHub(미국 등)에 백업하고, 각 백업 사본은 생성일로부터 7일 뒤 자동으로 삭제합니다.":
      "データベース全体を毎日暗号化してGitHub（米国など）にバックアップし、各バックアップコピーは作成日から7日後に自動的に削除します。",
    "계정이나 데이터를 삭제해도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.":
      "アカウントやデータを削除しても、削除前に作成したバックアップコピーには最大7日間残ることがあります。",
    "오류가 발생한 경우에만 이메일과 식별자를 제거한 오류 정보와 브라우저·기기 정보를 Sentry(미국)로 보냅니다. 전송 과정에서 IP 주소가 확인될 수 있습니다.":
      "エラーが発生した場合に限り、メールアドレスと識別子を除去したエラー情報とブラウザ・端末情報をSentry（米国）に送信します。送信の過程でIPアドレスが確認されることがあります。",
    "이미 저장된 정보로 개인을 식별할 수 없는 집계 수치만 산출하며, 이를 위해 정보를 추가로 수집하지 않습니다.":
      "すでに保存されている情報から個人を識別できない集計値のみを算出し、そのために追加の情報は収集しません。",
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
    "데이터 손실과 오류에 대비해 서비스를 안정적으로 운영하기 위한 개정입니다.":
      "本次修订旨在防范数据丢失和错误，保障服务稳定运行。",
    "데이터베이스 전체를 매일 암호화해 GitHub(미국 등)에 백업하고, 각 백업 사본은 생성일로부터 7일 뒤 자동으로 삭제합니다.":
      "我们每天将整个数据库加密备份至GitHub（美国等地区），每份备份副本在创建7天后自动删除。",
    "계정이나 데이터를 삭제해도 삭제 전에 만든 백업 사본에는 최대 7일 동안 남을 수 있습니다.":
      "即使您删除账户或数据，其内容仍可能在删除前创建的备份副本中保留最多7天。",
    "오류가 발생한 경우에만 이메일과 식별자를 제거한 오류 정보와 브라우저·기기 정보를 Sentry(미국)로 보냅니다. 전송 과정에서 IP 주소가 확인될 수 있습니다.":
      "仅在发生错误时，我们会将已移除电子邮件和标识符的错误信息以及浏览器和设备信息发送至Sentry（美国）。传输过程中可能会识别到您的IP地址。",
    "이미 저장된 정보로 개인을 식별할 수 없는 집계 수치만 산출하며, 이를 위해 정보를 추가로 수집하지 않습니다.":
      "我们仅根据已存储的信息生成无法识别个人的汇总数值，并且不会为此额外收集信息。",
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
