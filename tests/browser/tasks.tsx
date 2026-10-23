// Development-only browser fixture. Vite's production entry never imports this.
// All data below is in-memory; no login or live API is involved.
import React, { Profiler, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Task, Timer } from "../../src/api";
import { I18nProvider } from "../../src/i18n";
import { DayPlanner, type DayOffset } from "../../src/components/TaskSurfaces";
import "../../src/styles.css";

const project = { id: "11111111-1111-4111-8111-111111111111", name: "가상 프로젝트", color: "#B38600" };
const dates: Record<DayOffset, string> = { [-1]: "2026-09-15", 0: "2026-09-16", 1: "2026-09-17" };
const makeTask = (date: string, index: number): Task => ({
  id: `${date}-task-${index}`, title: `가상 할 일 ${index + 1}`, project_id: index % 2 ? project.id : null,
  notes: "", estimate_minutes: 25, priority: index % 5, due_at: null, scheduled_date: date,
  start_time: null, end_time: null, end_day_offset: 0, schedule_input_mode: "end_time",
  duration_minutes: null, reminder_enabled: false, reminder_offset_minutes: null,
  repeat_frequency: "none", repeat_interval: 1, repeat_end_type: "never", repeat_end_date: null,
  repeat_end_count: null, recurrence_series_id: null, recurrence_sequence: 1, recurrence_anchor_date: null,
  next_occurrence_id: null, completed_at: null, tracked_seconds: 0, version: 1,
  updated_at: "2026-09-16T00:00:00Z",
} as unknown as Task);
const count = Number(new URLSearchParams(location.search).get("tasks") ?? 120);

// Exposed for automated checks: profiler timings per commit.
const commits: { phase: string; actual: number; base: number }[] = [];
(window as unknown as { __taskCommits: typeof commits }).__taskCommits = commits;

function Fixture() {
  const [dayOffset, setDayOffset] = useState<DayOffset>(0);
  const [plans, setPlans] = useState(() => Object.fromEntries(
    Object.values(dates).map((date) => [date, Array.from({ length: count }, (_, i) => makeTask(date, i))]),
  ) as Record<string, Task[]>);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [timer, setTimer] = useState<Timer | null>(null);
  const [unrelated, setUnrelated] = useState(0);
  const [message, setMessage] = useState("가상 데이터");
  const update = (task: Task, patch: Partial<Task>) => setPlans((current) => ({
    ...current,
    [task.scheduled_date!]: current[task.scheduled_date!].map((item) => item.id === task.id ? { ...item, ...patch } : item),
  }));
  return <I18nProvider><div className="molip-app"><div className="workspace"><main className="workspace-main view-today">
    <p role="status">{message} · 무관한 갱신 {unrelated}</p>
    <button type="button" id="unrelated" onClick={() => setUnrelated((value) => value + 1)}>검증: 무관한 상위 갱신</button>
    <Profiler id="planner" onRender={(_id, phase, actual, base) => commits.push({ phase, actual, base })}>
      <DayPlanner
        dayOffset={dayOffset}
        dates={dates}
        plans={plans}
        onDayChange={setDayOffset}
        // A fresh object every render, exactly like App passes it.
        taskListProps={{
          projects: [project], timezone: "Asia/Seoul", compact: false, currentTimer: timer,
          selectedTaskIds: selected, busy: false, pendingTaskIds: new Set(),
          onSelect: (task) => setSelected((current) => {
            const next = new Set(current); if (next.has(task.id)) next.delete(task.id); else next.add(task.id); return next;
          }),
          onEdit: (task) => setMessage(`편집: ${task.title}`),
          onDelete: async (task) => setMessage(`삭제 요청: ${task.title}`),
          onDeleteSelected: async () => setMessage("선택 삭제 요청"),
          onComplete: async (task, completed) => update(task, { completed_at: completed ? new Date().toISOString() : null } as Partial<Task>),
          onStart: async (task) => setTimer({ id: "timer", task_id: task.id, status: "running" } as Timer),
        }}
      />
    </Profiler>
  </main></div></div></I18nProvider>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
