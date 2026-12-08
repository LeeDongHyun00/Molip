import type { MessageSegment } from "./types";

// Copy for the consent gate when this page's legal version is not the one the
// server requires. It says what to do (reload, or wait for the update) and
// never what the documents say.
export const consentVersionMessages: MessageSegment = {
  en: {
    "새 버전의 화면을 불러와야 합니다":
      "A new version of this page needs to load",
    "새 버전의 화면을 불러와야 합니다. 새로고침한 뒤 다시 시도해 주세요.":
      "A new version of this page needs to load. Reload and try again.",
    "몰입이 업데이트되어 이 화면에서는 계속할 수 없습니다. 새로고침해 주세요. 새로고침한 뒤에도 이 안내가 보이면 잠시 후 다시 시도해 주세요.":
      "Molip has been updated, so you can’t continue from this page. Please reload. If you still see this message after reloading, try again in a little while.",
    "서비스를 업데이트하고 있습니다": "Molip is being updated",
    "업데이트가 끝나면 계속할 수 있습니다. 잠시 후 다시 시도해 주세요.":
      "You can continue once the update is finished. Please try again in a little while.",
  },
  ja: {
    "새 버전의 화면을 불러와야 합니다":
      "新しいバージョンの画面を読み込む必要があります",
    "새 버전의 화면을 불러와야 합니다. 새로고침한 뒤 다시 시도해 주세요.":
      "新しいバージョンの画面を読み込む必要があります。再読み込みしてからもう一度お試しください。",
    "몰입이 업데이트되어 이 화면에서는 계속할 수 없습니다. 새로고침해 주세요. 새로고침한 뒤에도 이 안내가 보이면 잠시 후 다시 시도해 주세요.":
      "Molipが更新されたため、この画面からは続行できません。再読み込みしてください。再読み込み後もこの案内が表示される場合は、しばらくしてからもう一度お試しください。",
    "서비스를 업데이트하고 있습니다": "サービスを更新しています",
    "업데이트가 끝나면 계속할 수 있습니다. 잠시 후 다시 시도해 주세요.":
      "更新が完了すると続行できます。しばらくしてからもう一度お試しください。",
  },
  "zh-CN": {
    "새 버전의 화면을 불러와야 합니다": "需要加载新版本的页面",
    "새 버전의 화면을 불러와야 합니다. 새로고침한 뒤 다시 시도해 주세요.":
      "需要加载新版本的页面。请刷新后重试。",
    "몰입이 업데이트되어 이 화면에서는 계속할 수 없습니다. 새로고침해 주세요. 새로고침한 뒤에도 이 안내가 보이면 잠시 후 다시 시도해 주세요.":
      "Molip 已更新，无法在此页面继续。请刷新页面。如果刷新后仍看到此提示，请稍后再试。",
    "서비스를 업데이트하고 있습니다": "服务正在更新",
    "업데이트가 끝나면 계속할 수 있습니다. 잠시 후 다시 시도해 주세요.":
      "更新完成后即可继续。请稍后再试。",
  },
};
