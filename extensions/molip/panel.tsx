import { createRoot } from "react-dom/client";
import PlanImporter from "../../src/plan-import/PlanImporter";
import { validatePlan } from "../../src/plan-import/plan";

declare const chrome: { runtime: { sendMessage(message: unknown): Promise<{ url?: string; error?: string }> } };
createRoot(document.getElementById("root")!).render(<PlanImporter extension onSave={async (draft) => {
  const result = await chrome.runtime.sendMessage({ type: "molip.plan.open", plan: validatePlan(draft) });
  if (!result?.url || result.error) throw new Error(result?.error ?? "Molip 확인 화면을 열지 못했습니다. JSON 파일로 가져와 주세요.");
  return { url: result.url, label: "Molip 확인 화면 열기" };
}} />);
