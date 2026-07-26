import type { Task, Timer } from "./api";
import {
  documentPipAvailability,
  elapsedFromServerObservation,
  formatDuration,
} from "./domain.js";

interface DocumentPictureInPictureController {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureController;
  }
}

export interface PetWindowController {
  update(task: Task | undefined, timer: Timer | null, elapsedSeconds: number): void;
  close(): void;
}

export function supportsDocumentPip(win: Window = window): boolean {
  return documentPipAvailability(win).supported;
}

export function documentPipHelp(win: Window = window): string {
  return documentPipAvailability(win).reason;
}

function appendElement<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  parent: HTMLElement,
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  parent.append(element);
  return element;
}

export async function openPet(
  task: Task | undefined,
  timer: Timer | null,
  elapsedSeconds: number,
  onClose: () => void,
): Promise<PetWindowController> {
  const availability = documentPipAvailability(window);
  if (!availability.supported || !window.documentPictureInPicture) {
    throw new Error(availability.reason);
  }

  const pipWindow = await window.documentPictureInPicture.requestWindow({
    width: 320,
    height: 240,
  });
  const pipDocument = pipWindow.document;
  pipDocument.documentElement.lang = "ko";
  pipDocument.title = "Molip 웹 펫";

  const style = pipDocument.createElement("style");
  style.textContent = [
    "*{box-sizing:border-box}",
    "body{margin:0;padding:16px;font:14px/1.5 system-ui,sans-serif;color:#181818;background:#fff}",
    "main{text-align:center}",
    ".pet{font-size:56px;line-height:1;margin:8px 0}",
    ".state{font-weight:700;margin:.5rem 0}",
    ".task{overflow-wrap:anywhere}",
    ".timer{font-variant-numeric:tabular-nums;font-size:20px}",
    "button{font:inherit;padding:6px 10px}",
  ].join("");
  pipDocument.head.append(style);

  const main = appendElement(pipDocument, pipDocument.body, "main");
  const pet = appendElement(pipDocument, main, "div", "pet");
  pet.setAttribute("aria-hidden", "true");
  pet.textContent = "◖•ᴥ•◗";
  const state = appendElement(pipDocument, main, "p", "state");
  state.setAttribute("aria-live", "polite");
  const taskTitle = appendElement(pipDocument, main, "p", "task");
  taskTitle.setAttribute("aria-live", "polite");
  const timerText = appendElement(pipDocument, main, "p", "timer");
  const closeButton = appendElement(pipDocument, main, "button");
  closeButton.type = "button";
  closeButton.textContent = "창 닫기";

  let currentTask = task;
  let currentTimer = timer;
  let elapsedAtObservation = elapsedSeconds;
  let observedAt = performance.now();
  let closed = false;

  const render = () => {
    const nextState = currentTimer?.status === "running"
      ? "집중 중"
      : currentTimer?.status === "paused"
        ? "일시정지"
        : "대기 중";
    const nextTaskTitle = currentTask?.title ?? "할 일을 선택하세요";
    if (state.textContent !== nextState) state.textContent = nextState;
    if (taskTitle.textContent !== nextTaskTitle) taskTitle.textContent = nextTaskTitle;
    timerText.textContent = currentTimer
      ? formatDuration(
          elapsedFromServerObservation(
            currentTimer,
            elapsedAtObservation,
            observedAt,
            performance.now(),
          ),
        )
      : "00:00:00";
  };

  const intervalId = window.setInterval(render, 1000);

  const finish = () => {
    if (closed) return;
    closed = true;
    window.clearInterval(intervalId);
    window.removeEventListener("pagehide", closeFromOwner);
    pipWindow.removeEventListener("pagehide", finish);
    closeButton.removeEventListener("click", close);
    onClose();
  };

  const close = () => {
    if (closed) return;
    try {
      pipWindow.close();
    } finally {
      finish();
    }
  };

  const closeFromOwner = () => close();

  closeButton.addEventListener("click", close);
  pipWindow.addEventListener("pagehide", finish);
  window.addEventListener("pagehide", closeFromOwner);
  render();

  return {
    update(nextTask, nextTimer, nextElapsedSeconds) {
      if (closed) return;
      currentTask = nextTask;
      currentTimer = nextTimer;
      elapsedAtObservation = nextElapsedSeconds;
      observedAt = performance.now();
      render();
    },
    close,
  };
}
