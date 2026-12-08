import { createContext, useContext } from "react";

import type { ApiCapabilities } from "./api";

/**
 * Server features that ship dark. App reads them from /health once a
 * signed-in workspace opens and supplies them here; until then, and on every
 * screen outside the workspace, both are off and the web looks as it did
 * before the features existed.
 */
export interface FeatureFlags {
  pushReminders: boolean;
  planGeneration: boolean;
}

export const DARK_FEATURE_FLAGS: FeatureFlags = Object.freeze({
  pushReminders: false,
  planGeneration: false,
});

export function featureFlagsFromCapabilities(
  capabilities: ApiCapabilities,
): FeatureFlags {
  return {
    pushReminders: capabilities.push_reminders,
    planGeneration: capabilities.plan_generation,
  };
}

export const FeatureFlagsContext = createContext<FeatureFlags>(
  DARK_FEATURE_FLAGS,
);

export function useFeatureFlags(): FeatureFlags {
  return useContext(FeatureFlagsContext);
}
