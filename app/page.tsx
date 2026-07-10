"use client";

import type { CSSProperties, FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";

type Task = {
  id: string;
  title: string;
  note: string;
  minutes: number;
  completed: boolean;
};

type SavedState = {
  tasks: Task[];
  selectedTaskId: string;
  elapsedSeconds: number;
  running: boolean;
  blockedApps: string[];
};

const STORAGE_KEY = "molip.today.v1";

const INITIAL_TASKS: Task[] = [
  {
    id: "project",
    title: "프로젝트 집중 작업",
    note: "가장 중요한 일 · 지금 집중 중",
    minutes: 120,
    completed: false,
  },
  {
    id: "jobs",
    title: "구인공고 확인",
    note: "빠른 작업 · 5개만 보기",
    minutes: 30,
    completed: false,
  },
  {
    id: "portfolio",
    title: "포트폴리오 정리",
    note: "디자인 케이스 업데이트",
    minutes: 60,
    completed: false,
  },
  {
    id: "mail",
    title: "메일함 비우기",
    note: "완료 · 실제 12분",
    minutes: 12,
    completed: true,
  },
];

const BLOCKABLE_APPS = [
  { name: "YouTube", mark: "YT" },
  { name: "Steam", mark: "ST" },
  { name: "Discord", mark: "DI" },
  { name: "X", mark: "X" },
];

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function formatClock(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours}시간 ${rest}분`;
  if (hours) return `${hours}시간`;
  return `${rest}분`;
}

function parseTaskInput(value: string) {
  const hourMatch = value.match(/(\d+(?:\.\d+)?)\s*시간/);
  const minuteMatch = value.match(/(\d+)\s*분/);
  const hours = hourMatch ? Number(hourMatch[1]) : 0;
  const minutes = minuteMatch ? Number(minuteMatch[1]) : 0;
  const plannedMinutes = Math.max(5, Math.round(hours * 60 + minutes) || 30);
  const title =
    value
      .replace(/\d+(?:\.\d+)?\s*시간/g, "")
      .replace(/\d+\s*분/g, "")
      .replace(/[·,]/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "새로운 할 일";
  return { title, minutes: plannedMinutes };
}

export default function Home() {
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [selectedTaskId, setSelectedTaskId] = useState("project");
  const [elapsedSeconds, setElapsedSeconds] = useState(42 * 60 + 18);
  const [running, setRunning] = useState(true);
  const [blockedApps, setBlockedApps] = useState([
    "YouTube",
    "Steam",
    "Discord",
  ]);
  const [taskInput, setTaskInput] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [activeNav, setActiveNav] = useState("today");
  const [toast, setToast] = useState("");

  const activeTask =
    tasks.find((task) => task.id === selectedTaskId) ?? tasks[0];
  const completedCount = tasks.filter((task) => task.completed).length;
  const openMinutes = tasks
    .filter((task) => !task.completed)
    .reduce((total, task) => total + task.minutes, 0);
  const totalMinutes = tasks.reduce((total, task) => total + task.minutes, 0);
  const plannedSeconds = Math.max(1, (activeTask?.minutes ?? 1) * 60);
  const timerProgress = Math.min(100, (elapsedSeconds / plannedSeconds) * 100);
  const dayProgress = tasks.length
    ? Math.round((completedCount / tasks.length) * 100)
    : 0;

  const planMessage = useMemo(
    () => `오늘은 ${formatMinutes(openMinutes)}이면 충분해요`,
    [openMinutes],
  );

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const value = JSON.parse(saved) as SavedState;
        if (Array.isArray(value.tasks) && value.tasks.length) setTasks(value.tasks);
        if (value.selectedTaskId) setSelectedTaskId(value.selectedTaskId);
        if (Number.isFinite(value.elapsedSeconds))
          setElapsedSeconds(value.elapsedSeconds);
        if (typeof value.running === "boolean") setRunning(value.running);
        if (Array.isArray(value.blockedApps)) setBlockedApps(value.blockedApps);
      }
    } catch {
      // A clean default is safer than blocking the app on damaged local data.
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const value: SavedState = {
      tasks,
      selectedTaskId,
      elapsedSeconds,
      running,
      blockedApps,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  }, [tasks, selectedTaskId, elapsedSeconds, running, blockedApps, hydrated]);

  useEffect(() => {
    if (!running || !activeTask || activeTask.completed) return;
    const interval = window.setInterval(
      () => setElapsedSeconds((seconds) => seconds + 1),
      1000,
    );
    return () => window.clearInterval(interval);
  }, [running, activeTask]);

  useEffect(() => {
    if (!running || elapsedSeconds < plannedSeconds) return;
    setRunning(false);
    setToast("목표 시간을 채웠어요. 잠깐 쉬어가도 좋아요.");
  }, [elapsedSeconds, plannedSeconds, running]);

  useEffect(() => {
    if (!focusMode) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocusMode(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focusMode]);

  function announce(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  }

  function handleAddTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!taskInput.trim()) return;
    const parsed = parseTaskInput(taskInput);
    const task: Task = {
      id: window.crypto?.randomUUID?.() ?? String(Date.now()),
      title: parsed.title,
      note: "AI가 예상 시간을 반영했어요",
      minutes: parsed.minutes,
      completed: false,
    };
    setTasks((current) => [task, ...current]);
    setTaskInput("");
    announce(`${task.title}, ${formatMinutes(task.minutes)}으로 추가했어요.`);
  }

  function toggleTask(task: Task) {
    const nextCompleted = !task.completed;
    setTasks((current) =>
      current.map((item) =>
        item.id === task.id ? { ...item, completed: nextCompleted } : item,
      ),
    );
    if (task.id === selectedTaskId && nextCompleted) setRunning(false);
    announce(nextCompleted ? "할 일을 완료했어요." : "할 일을 다시 열었어요.");
  }

  function startTask(task: Task) {
    setSelectedTaskId(task.id);
    setElapsedSeconds(0);
    setRunning(true);
    announce(`${task.title} 집중을 시작했어요.`);
  }

  function toggleBlockedApp(name: string) {
    setBlockedApps((current) =>
      current.includes(name)
        ? current.filter((app) => app !== name)
        : [...current, name],
    );
  }

  function jumpTo(sectionId: string, navId: string) {
    setActiveNav(navId);
    document.getElementById(sectionId)?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
      block: "center",
    });
  }

  const dialStyle = { "--progress": timerProgress } as CSSProperties;
  const dayStyle = { "--day-progress": dayProgress } as CSSProperties;

  return (
    <div className="app-background">
      <main className="app-window" id="today">
        <header className="mac-titlebar">
          <div className="traffic-lights" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <strong>몰입 · 오늘</strong>
          <span className="mac-status">
            <i aria-hidden="true" /> Mac 보호 준비됨
          </span>
        </header>

        <div className="app-shell">
          <aside className="sidebar">
            <a className="brand" href="#today" aria-label="몰입 홈">
              <span className="brand-mark">M</span>
              <span>몰입</span>
            </a>

            <nav className="primary-nav" aria-label="주요 메뉴">
              <button
                className={activeNav === "today" ? "active" : ""}
                onClick={() => jumpTo("today", "today")}
              >
                <i aria-hidden="true" /> 오늘 <span>{tasks.length}</span>
              </button>
              <button
                className={activeNav === "timer" ? "active" : ""}
                onClick={() => jumpTo("focus-timer", "timer")}
              >
                <i aria-hidden="true" /> 타이머 <span>{running ? "LIVE" : ""}</span>
              </button>
              <button
                className={activeNav === "blocker" ? "active" : ""}
                onClick={() => jumpTo("blocker", "blocker")}
              >
                <i aria-hidden="true" /> 차단 <span>{blockedApps.length}</span>
              </button>
              <button
                className={activeNav === "report" ? "active" : ""}
                onClick={() => jumpTo("daily-progress", "report")}
              >
                <i aria-hidden="true" /> 리포트 <span>{dayProgress}%</span>
              </button>
            </nav>

            <div className="streak-card">
              <span>이번 주 연속 몰입</span>
              <strong>4일</strong>
              <div className="streak-days" aria-label="월요일부터 목요일까지 몰입 완료">
                <i className="done">월</i>
                <i className="done">화</i>
                <i className="done">수</i>
                <i className="done">목</i>
                <i>금</i>
              </div>
            </div>

            <div className="profile">
              <span className="avatar">DH</span>
              <span>
                <b>동현</b>
                <small>개인 워크스페이스</small>
              </span>
            </div>
          </aside>

          <section className="workspace">
            <header className="workspace-header">
              <div>
                <p>7월 10일 금요일 · 오늘의 계획</p>
                <h1>좋은 오후예요, 동현님</h1>
              </div>
              <div className="ai-message">
                <span>AI 플래너</span>
                <strong>{planMessage}</strong>
              </div>
            </header>

            <div className="dashboard-grid">
              <section className="plan-panel" aria-labelledby="today-heading">
                <div className="panel-heading">
                  <div>
                    <span className="section-kicker">TODAY</span>
                    <h2 id="today-heading">오늘 할 일</h2>
                  </div>
                  <div className="compact-progress" aria-label={`${completedCount}개 완료, 전체 ${tasks.length}개`}>
                    <span>{completedCount} / {tasks.length} 완료</span>
                    <div><i style={{ width: `${dayProgress}%` }} /></div>
                  </div>
                </div>

                <div className="task-list">
                  {tasks.map((task) => (
                    <article
                      className={`task-row ${
                        task.id === selectedTaskId && !task.completed ? "selected" : ""
                      } ${task.completed ? "completed" : ""}`}
                      key={task.id}
                    >
                      <button
                        className="task-check"
                        aria-label={`${task.title} ${task.completed ? "완료 취소" : "완료"}`}
                        aria-pressed={task.completed}
                        onClick={() => toggleTask(task)}
                      >
                        <span aria-hidden="true">✓</span>
                      </button>
                      <div className="task-copy">
                        <strong>{task.title}</strong>
                        <small>{task.note}</small>
                      </div>
                      <span className="task-duration">
                        {task.completed ? "완료" : formatMinutes(task.minutes)}
                      </span>
                      {!task.completed && task.id !== selectedTaskId ? (
                        <button className="task-start" onClick={() => startTask(task)}>
                          시작
                        </button>
                      ) : null}
                    </article>
                  ))}
                </div>

                <form className="quick-add" onSubmit={handleAddTask}>
                  <label htmlFor="task-input">AI로 할 일 빠르게 추가</label>
                  <div>
                    <span aria-hidden="true">＋</span>
                    <input
                      id="task-input"
                      value={taskInput}
                      onChange={(event) => setTaskInput(event.target.value)}
                      placeholder="예: 프로젝트 2시간, 구인공고 30분"
                    />
                    <button type="submit">추가</button>
                  </div>
                  <small>할 일과 시간을 함께 적으면 자동으로 계획에 반영돼요.</small>
                </form>

                <aside className="ai-insight">
                  <span>AI 제안</span>
                  <p>
                    프로젝트 작업 뒤 10분 쉬고 구인공고를 확인하면 집중 흐름을
                    유지하기 좋아요.
                  </p>
                </aside>
              </section>

              <div className="focus-column">
                <section
                  className="timer-panel"
                  id="focus-timer"
                  aria-labelledby="timer-heading"
                >
                  <div className="timer-copy">
                    <span className="live-label">
                      <i aria-hidden="true" /> {running ? "FOCUS LIVE" : "FOCUS PAUSED"}
                    </span>
                    <h2 id="timer-heading">{activeTask?.title ?? "집중할 일을 골라주세요"}</h2>
                    <p>
                      {running
                        ? "방해 요소를 잠갔어요. 지금은 이 일 하나면 충분해요."
                        : "준비되면 다시 시작하세요. 흐름은 그대로 저장돼요."}
                    </p>
                    <div className="timer-actions">
                      <button
                        className="primary-action"
                        onClick={() => setRunning((current) => !current)}
                        disabled={!activeTask || activeTask.completed}
                      >
                        {running ? "일시정지" : "계속하기"}
                      </button>
                      <button
                        className="secondary-action"
                        onClick={() => {
                          setRunning(false);
                          announce("집중 세션을 기록했어요.");
                        }}
                      >
                        세션 종료
                      </button>
                    </div>
                    <button className="focus-mode-button" onClick={() => setFocusMode(true)}>
                      크게 보기
                    </button>
                  </div>

                  <div
                    className="timer-dial"
                    style={dialStyle}
                    role="img"
                    aria-label={`${Math.round(timerProgress)}퍼센트 진행, ${formatClock(elapsedSeconds)} 경과`}
                  >
                    <div>
                      <strong>{formatClock(elapsedSeconds)}</strong>
                      <span>
                        {formatMinutes(activeTask?.minutes ?? 0)} 목표 · {Math.round(timerProgress)}%
                      </span>
                    </div>
                  </div>
                </section>

                <div className="lower-grid">
                  <section className="blocker-panel" id="blocker" aria-labelledby="blocker-heading">
                    <div className="panel-heading small">
                      <div>
                        <span className="section-kicker">PROTECT</span>
                        <h2 id="blocker-heading">방해 차단</h2>
                      </div>
                      <span className={`protection-state ${running ? "on" : ""}`}>
                        <i aria-hidden="true" /> {running ? "보호 중" : "대기 중"}
                      </span>
                    </div>
                    <div className="app-toggles" aria-label="차단할 앱과 사이트">
                      {BLOCKABLE_APPS.map((app) => {
                        const selected = blockedApps.includes(app.name);
                        return (
                          <button
                            key={app.name}
                            aria-pressed={selected}
                            onClick={() => toggleBlockedApp(app.name)}
                          >
                            <span>{app.mark}</span>
                            {app.name}
                            <i aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                    <p className="blocker-note">
                      웹에서는 차단 목록을 미리 설정하고, Mac 앱에서 실제 시스템 차단이
                      적용됩니다.
                    </p>
                  </section>

                  <section
                    className="progress-panel"
                    id="daily-progress"
                    aria-labelledby="progress-heading"
                    style={dayStyle}
                  >
                    <div className="panel-heading small">
                      <div>
                        <span className="section-kicker">REPORT</span>
                        <h2 id="progress-heading">오늘의 진척</h2>
                      </div>
                      <span className="report-percent">{dayProgress}%</span>
                    </div>
                    <strong className="progress-number">
                      {completedCount}<span> / {tasks.length}</span>
                    </strong>
                    <p>완료 · 전체 계획 {formatMinutes(totalMinutes)}</p>
                    <div className="day-progress" aria-hidden="true"><i /></div>
                    <div className="report-footer">
                      <span>집중 {formatClock(elapsedSeconds)}</span>
                      <span>차단 {blockedApps.length}개</span>
                    </div>
                  </section>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {focusMode ? (
        <div className="focus-overlay" role="dialog" aria-modal="true" aria-labelledby="focus-title">
          <button className="overlay-close" onClick={() => setFocusMode(false)} aria-label="집중 화면 닫기">
            닫기
          </button>
          <span className="live-label"><i aria-hidden="true" /> FOCUS MODE</span>
          <h2 id="focus-title">{activeTask?.title}</h2>
          <div className="overlay-time">{formatClock(elapsedSeconds)}</div>
          <p>{blockedApps.length}개의 방해 요소를 막고 있어요.</p>
          <button className="overlay-pause" onClick={() => setRunning((current) => !current)}>
            {running ? "일시정지" : "계속하기"}
          </button>
          <small>Esc 키로 돌아가기</small>
        </div>
      ) : null}

      <div className={`toast ${toast ? "show" : ""}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  );
}
