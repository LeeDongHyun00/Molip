import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type PlanGenerationStatus, type User } from "../api";
import { useI18n } from "../i18n";
import { planImportMessages } from "../locales/planImport";
import { registerImportMessages, translate as t } from "./i18n";
import PlanImporter, { type ServerAi } from "./PlanImporter";
import { validatePlan, type Plan } from "./plan";

// This route is the only screen that shows the /import copy, so its catalog
// ships with this chunk rather than with the one every visitor downloads.
registerImportMessages(planImportMessages);

export default function ImportPage() {
  const { locale } = useI18n();
  // This route has no view title of its own; the tab keeps the brand name in
  // the screen's language, as the workspace does before it opens.
  useEffect(() => { document.title = t("몰입 Molip"); }, [locale]);
  const [incoming, setIncoming] = useState<Plan | null>(null);
  // /import#paste opens the paste view first; the goal composer is the default.
  const [initialMode] = useState(() => location.hash === "#paste" ? "import" as const : "goal" as const);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState("");
  const [serverReady, setServerReady] = useState(false);
  const [generationAvailable, setGenerationAvailable] = useState(false);
  const [generationStatus, setGenerationStatus] = useState<PlanGenerationStatus | null>(null);
  const checkAccount = useCallback(async () => {
    void api.browserImportAvailable().then(setServerReady).catch(() => setServerReady(false));
    void api.planGenerationAvailable().then(setGenerationAvailable).catch(() => setGenerationAvailable(false));
    try { const { user } = await api.me(); setUser(user); setAuthError(user.consent_required ? t("Molip 메인 화면에서 약관 동의를 완료해 주세요") : ""); }
    catch { setUser(null); }
  }, []);
  const signedIn = Boolean(user && !user.consent_required);
  useEffect(() => {
    if (!generationAvailable || !user || user.consent_required) { setGenerationStatus(null); return; }
    let active = true;
    api.planGenerationStatus({ expectedOwnerId: user.id })
      .then((status) => { if (active) setGenerationStatus(status); })
      .catch(() => { if (active) setGenerationStatus(null); });
    return () => { active = false; };
  }, [generationAvailable, user]);
  const serverAi = useMemo<ServerAi | undefined>(() => {
    if (!generationAvailable || !user || user.consent_required) return undefined;
    return {
      status: generationStatus,
      accept: async () => {
        if (!generationStatus) return;
        setGenerationStatus(await api.acceptPlanGenerationConsent(generationStatus.consent.version, { expectedOwnerId: user.id }));
      },
      withdraw: async () => {
        await api.withdrawPlanGenerationConsent({ expectedOwnerId: user.id });
        // The server is the record of consent, so the screen shows what it
        // holds now; if that read fails, the withdrawal still happened.
        try { setGenerationStatus(await api.planGenerationStatus({ expectedOwnerId: user.id })); }
        catch { setGenerationStatus((current) => current && { ...current, consent: { ...current.consent, accepted: false } }); }
      },
      generate: async (goal, requestKey) => {
        // The plan starts on the user's local today, in their profile time zone.
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: user.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        try {
          const generated = await api.generatePlan(goal, today, requestKey, { expectedOwnerId: user.id });
          setGenerationStatus((current) => current ? { ...current, quota: generated.quota } : current);
          return generated;
        } catch (error) {
          // A quota or consent change on the server should show up right away.
          void api.planGenerationStatus({ expectedOwnerId: user.id }).then(setGenerationStatus).catch(() => undefined);
          throw error;
        }
      },
    };
  }, [generationAvailable, generationStatus, user]);
  useEffect(() => {
    void checkAccount();
    const onFocus = () => { void checkAccount(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [checkAccount]);
  useEffect(() => {
    // No plan data in URLs. The random token identifies an expiring, one-use
    // extension-session handoff. Received data remains an untrusted draft.
    const token = new URLSearchParams(location.hash.slice(1)).get("handoff");
    if (!token || !/^[a-f0-9-]{36}$/.test(token)) return;
    const receive = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== "molip.plan.delivery" || event.data?.token !== token) return;
      try { setIncoming(validatePlan(event.data.plan)); history.replaceState(null, "", location.pathname); }
      catch { setAuthError(t("확장 프로그램의 계획을 읽지 못했습니다 JSON 파일로 가져와 주세요")); }
      window.removeEventListener("message", receive); clearInterval(timer); clearTimeout(timeout);
    };
    const ready = () => window.postMessage({ type: "molip.plan.ready", token }, location.origin);
    window.addEventListener("message", receive); ready();
    const timer = window.setInterval(ready, 500);
    const timeout = window.setTimeout(() => { clearInterval(timer); window.removeEventListener("message", receive); setAuthError(t("전달 시간이 만료되었습니다 확장 프로그램에서 다시 보내거나 JSON 파일을 열어 주세요")); }, 15000);
    return () => { clearTimeout(timeout); clearInterval(timer); window.removeEventListener("message", receive); };
  }, []);
  return <PlanImporter incoming={incoming} initialMode={initialMode} account={signedIn && user ? user.email : undefined} authError={authError} serverAi={serverAi}
    saveUnavailableReason={serverReady ? undefined : t("현재 연결된 서버는 저장 기능 업데이트 전이거나 연결을 확인하지 못했습니다 계획 정리·수정·JSON 내려받기를 먼저 검증할 수 있습니다")}
    refreshConnection={() => { void checkAccount(); }}
    login={() => { window.open("/login", "_blank", "noopener,noreferrer"); }}
    onSave={async (plan, requestId) => {
      if (!user || user.consent_required) throw new Error(t("먼저 Molip에 로그인하고 약관 동의를 완료해 주세요"));
      if (!serverReady) throw new Error(t("서버의 가져오기 기능을 먼저 업데이트해 주세요"));
      const saved = await api.importBrowserPlan(plan, requestId, { expectedOwnerId: user.id });
      return { url: `/roadmap/${saved.project.id}`, label: t("로드맵 열기") };
    }} />;
}
