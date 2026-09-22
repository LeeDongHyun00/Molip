// Development-only browser fixture. Vite's production entry never imports this.
// All data and mutations below are in-memory; no login or live API is involved.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type RoadmapSnapshot, type Task } from "../../src/api";
import { I18nProvider } from "../../src/i18n";
import { RoadmapView } from "../../src/components/RoadmapSurfaces";
import { AppSidebar } from "../../src/components/AppChrome";
import "../../src/styles.css";

const project = { id: "11111111-1111-4111-8111-111111111111", name: "포트폴리오 출시", color: "#B38600" };
const titles = ["범위와 템플릿 정하기", "작업물 3개 소개하기", "모바일 점검과 출시"];
const snapshot: RoadmapSnapshot = {
  project,
  stages: titles.map((title, index) => ({
    id: `stage-${index}`, project_id: project.id, title,
    description: "완료 기준: 다음 단계로 넘어가기 전에 작업 결과를 확인합니다.\n확인할 내용과 남은 질문을 여기에 정리합니다.",
    position: index, start_date: null, target_date: null, version: 1,
    created_at: "2026-09-16T00:00:00Z", updated_at: "2026-09-16T00:00:00Z",
  })),
  tasks: ["템플릿 후보 두 개를 비교하고 하나 선택하기", "화면 구성과 작업물 소개 순서 정하기", "첫 번째 작업물의 역할과 결과 정리하기", "모바일에서 연락 링크와 화면 확인하기"].map((title, index) => ({
    id: `task-${index}`, title, project_id: project.id,
    roadmap_stage_id: `stage-${Math.max(0, index - 1)}`, roadmap_position: index,
    notes: "가상 데이터입니다.", estimate_minutes: 45, priority: 3,
    completed_at: null, scheduled_date: null, end_day_offset: 0,
    tracked_seconds: 0, version: 1, updated_at: "2026-09-16T00:00:00Z",
  } as Task)),
};
api.capabilities = async () => ({ roadmap: true, roadmap_today: true, roadmap_stage_update: true });
api.roadmap = async () => structuredClone(snapshot);
api.createRoadmapStage = async () => { throw new Error("가상 화면에서는 단계 저장을 사용하지 않습니다."); };
api.updateRoadmapStage = async () => { throw new Error("가상 화면에서는 단계 저장을 사용하지 않습니다."); };

function Fixture() {
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("가상 데이터 · 운영 계정에는 저장하지 않습니다");
  return <I18nProvider><div className="molip-app">
    <AppSidebar activeView="roadmap" dayName="오늘" tasks={snapshot.tasks} projects={[project]}
      onNavigate={(view) => setMessage(`메뉴 선택: ${view}`)} onProject={() => setMessage("포트폴리오 출시 선택")} />
    <div className="workspace">
      <header className="page-header"><h1>로드맵</h1></header>
    <main className="workspace-main view-roadmap">
      <p role="status" style={{ color: "var(--muted)", fontSize: "0.875rem" }}>{message}</p>
      <RoadmapView userId="fixture-user" projects={[project]} selectedProjectId={project.id}
        today="2026-09-16" refreshRevision={revision} currentTimer={null}
        onProjectChange={() => {}} onRequestCreateTask={() => setMessage("할 일 추가 요청 확인")}
        onEditTask={(task) => setMessage(`내용 보기: ${task.title}`)}
        onStartTask={(task) => setMessage(`집중 시작 요청 확인: ${task.title}`)}
        onCompleteTask={(task, completed) => {
          const target = snapshot.tasks.find((item) => item.id === task.id)!;
          target.completed_at = completed ? new Date().toISOString() : null;
          setRevision((value) => value + 1);
        }} />
      <button type="button" onClick={() => {
        snapshot.tasks.forEach((task) => { task.completed_at = new Date().toISOString(); });
        setRevision((value) => value + 1);
      }}>검증: 전체 완료</button>
    </main></div>
  </div></I18nProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
