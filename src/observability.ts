import { translate as t } from "./i18n";

export interface ClientErrorContext {
  source: string;
  componentStack?: string;
  extra?: Record<string, unknown>;
}

export interface ClientErrorEvent {
  message: string;
  name: string;
  stack?: string;
  context: ClientErrorContext;
  path: string;
  occurredAt: string;
}

const CLIENT_ERROR_EVENT = "molip:client-error";

function toError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  if (typeof reason === "string") return new Error(reason);

  try {
    return new Error(JSON.stringify(reason));
  } catch {
    return new Error(t("알 수 없는 클라이언트 오류"));
  }
}

export function reportClientError(
  reason: unknown,
  context: ClientErrorContext,
): ClientErrorEvent {
  const error = toError(reason);
  const event: ClientErrorEvent = {
    message: error.message,
    name: error.name,
    stack: error.stack,
    context,
    path: window.location.pathname,
    occurredAt: new Date().toISOString(),
  };

  console.error("[molip]", event);
  window.dispatchEvent(
    new CustomEvent<ClientErrorEvent>(CLIENT_ERROR_EVENT, { detail: event }),
  );
  return event;
}

export function installGlobalErrorReporting(): () => void {
  const handleError = (event: ErrorEvent) => {
    reportClientError(event.error ?? event.message, {
      source: "window-error",
      extra: {
        filename: event.filename || undefined,
        line: event.lineno || undefined,
        column: event.colno || undefined,
      },
    });
  };
  const handleRejection = (event: PromiseRejectionEvent) => {
    reportClientError(event.reason, { source: "unhandled-rejection" });
  };

  window.addEventListener("error", handleError);
  window.addEventListener("unhandledrejection", handleRejection);

  return () => {
    window.removeEventListener("error", handleError);
    window.removeEventListener("unhandledrejection", handleRejection);
  };
}

export { CLIENT_ERROR_EVENT };
