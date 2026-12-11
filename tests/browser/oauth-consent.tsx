// Development-only browser fixture. Vite's production entry never imports this.
// It renders the OAuth consent panel from synthetic details: no login, no API
// call, and the decision buttons only log. Query parameters:
//   lang=ko|en|ja|zh-CN      display language (read by I18nProvider)
//   redirect=https|loopback  loopback shows the this-computer warning; real
//                            requests carry a loopback redirect only once the
//                            server (Edge and database) accepts one
//   long=1                   a long client name and host, to check wrapping
import { createRoot } from "react-dom/client";
import type { OAuthAuthorizationDetails } from "../../src/api";
import { I18nProvider, prepareLocale } from "../../src/i18n";
import { OAuthAuthorizationPanel } from "../../src/OAuthConsentPage";
import "../../src/styles.css";

const query = new URLSearchParams(location.search);
const loopback = query.get("redirect") === "loopback";
const long = query.get("long") === "1";

const name = long
  ? "Example Assistant Workspace Averyverylongunbrokenclientnamewithoutanyspacestocheckwrapping Preview Build 2026"
  : loopback ? "Example CLI" : "Example Assistant";
const redirectUri = loopback
  ? "http://127.0.0.1:53682/callback"
  : long
    ? "https://callback-receiver-for-the-example-assistant-workspace.region-identifier-label.connector-platform.example/oauth/callback"
    : "https://connector.example/oauth/callback";

const details: OAuthAuthorizationDetails = {
  authorization_id: "fixture-request",
  client: { id: "fixture-client", name, uri: "https://connector.example/", logo_uri: null },
  user: { id: "00000000-0000-4000-8000-000000000001", email: "person@example.test" },
  scope: "roadmap.write",
  redirect_uri: redirectUri,
};

const decide = (decision: string) => () => console.info(`OAuth consent fixture: ${decision}`);

const root = createRoot(document.getElementById("root")!);
const render = () => root.render(
  <I18nProvider>
    <OAuthAuthorizationPanel busy={false} details={details} error=""
      onApprove={decide("approve")} onDeny={decide("deny")} onOtherAccount={decide("other account")} />
  </I18nProvider>,
);
// Like the production entry: wait for the catalog so the first paint is translated.
prepareLocale().then(render, (error: unknown) => {
  console.error(error);
  render();
});
