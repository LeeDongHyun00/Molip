import { useState } from "react";
import { createRoot } from "react-dom/client";
import PlanImporter from "../../src/plan-import/PlanImporter";
import { validatePlan, type Plan } from "../../src/plan-import/plan";
const writes = new Map<string, Plan>();
function Fixture() {
  const [calls, setCalls] = useState(0);
  const [failOnce, setFailOnce] = useState(false);
  return <>
    <aside style={{ padding: 16, background: "#fff1ce", fontFamily: "sans-serif" }}>
      <strong>저장 시뮬레이션 · 실제 Molip 데이터에 영향을 주지 않습니다.</strong>
      <p>저장 요청 {calls}회 · 생성된 로드맵 {writes.size}개</p>
      <label><input type="checkbox" checked={failOnce} onChange={e => setFailOnce(e.target.checked)} />다음 저장의 응답 유실을 재현하기</label>
    </aside>
    <PlanImporter account="검증용 계정 (이 화면 안에서만 저장)" onSave={async (plan, key) => {
      validatePlan(plan); setCalls(n => n + 1);
      const before = writes.get(key);
      if (before && JSON.stringify(before) !== JSON.stringify(plan)) throw Error("동일 요청의 내용이 변경되었습니다.");
      writes.set(key, structuredClone(plan));
      if (failOnce) { setFailOnce(false); throw Error("응답 유실 시뮬레이션입니다. 다시 저장해도 같은 로드맵으로 처리됩니다."); }
      return { url: "#simulation-saved", label: "시뮬레이션 저장 완료" };
    }} />
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
