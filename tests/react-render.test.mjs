import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("the React application renders a visible initial screen", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
    const markup = renderToStaticMarkup(React.createElement(App));

    assert.match(markup, /<main class="app-loading" aria-busy="true">/);
    assert.match(markup, /class="loading-shell"/);
    assert.match(markup, /role="status">앱 불러오는 중/);
    assert.doesNotMatch(markup, /style="[^"]*background:\s*(?:#000|black)/i);
  } finally {
    await vite.close();
  }
});
