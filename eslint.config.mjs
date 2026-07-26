import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "backend/**", "apple/**", "app/**", "worker/**", "examples/**"] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { globals: { window: "readonly", document: "readonly", crypto: "readonly", fetch: "readonly", FormData: "readonly", Intl: "readonly", confirm: "readonly", setInterval: "readonly", clearInterval: "readonly" } },
    rules: { "@typescript-eslint/no-explicit-any": "off" }
  }
);
