// 인수인계 문서 (M1-4, 모드 해체 2번). Claude 에서 하던 일을 Codex 새 세션에 붙여도 같은 한 장.
// 모양: 목표, 남은 일, 바뀐 것, 근거, 막힌 것. 외부 입력의 본문은 넣지 않는다 (2026-11-13 검토)
import type { ChangeRow, Decision, Milestone, Store, Task } from "./db/store.js";
import { dDay, kstDate } from "./today.js";

export type HandoffScope = { projectId?: string; milestoneId?: string; taskId?: string };

const STATUS: Record<string, string> = { todo: "할 일", doing: "진행 중", done: "완료" };
const BLOCKED: Record<string, string> = {
  my_decision: "내 결정 대기",
  ai_working: "AI 작업 중",
  external: "외부 응답 대기",
  tech: "기술 문제",
};

// 바깥 글이 인수인계 문서의 제목이나 별도 단락으로 렌더링되지 않게 한 줄로 표시한다.
function taskText(task: Task, value: string) {
  if (task.external_text !== 1) return value;
  const inline = value
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .replace(/[\\`*_{}[\]()#+!<>|&~]/g, "\\$&");
  return `[자료] ${inline}`;
}

export function buildHandoff(
  store: Store,
  scope: HandoffScope,
  now: Date,
): { title: string; text: string } | null {
  const all = store.listTasks();
  let title: string;
  let goal: string[] = [];
  let tasks: Task[];
  if (scope.taskId) {
    const t = store.getTask(scope.taskId);
    if (!t) return null;
    title = taskText(t, t.title);
    const m = t.milestone_id ? store.getMilestone(t.milestone_id) : undefined;
    goal = [`- 이 할 일: ${title}`, ...(m ? [goalLine(m)] : [])];
    tasks = [t];
  } else if (scope.milestoneId) {
    const m = store.getMilestone(scope.milestoneId);
    if (!m) return null;
    title = m.name;
    goal = [goalLine(m)];
    tasks = all.filter((t) => t.milestone_id === m.id);
  } else if (scope.projectId) {
    const p = store.getProject(scope.projectId);
    if (!p) return null;
    title = p.name;
    const ms = store.listMilestones(p.id);
    goal = ms.length ? ms.map(goalLine) : ["- 마일스톤 없음"];
    tasks = all.filter((t) => t.project_id === p.id);
  } else return null;

  const ids = new Set(tasks.map((t) => t.id));
  const open = tasks.filter((t) => t.status !== "done");
  const blocked = open.filter((t) => t.blocked_reason);
  const left = open.filter((t) => !t.blocked_reason);
  const changes = store
    .listChanges({ limit: 200 })
    .filter((c) => c.entity === "task" && ids.has(c.entity_id))
    .slice(0, 10);
  const decisions = store
    .listDecisions({ limit: 500 })
    .filter((d) => ids.has(d.task_id) && d.answered_at)
    .slice(0, 5);
  const external = tasks.filter((t) => t.external_text === 1).length;
  const byId = new Map(tasks.map((t) => [t.id, t]));

  const taskLine = (t: Task) => {
    const bits = [STATUS[t.status] ?? t.status];
    if (t.due_at) bits.push(dLabel(dDay(t.due_at, now)));
    if (t.owner === "ai") bits.push("AI 담당");
    const note = t.progress_note ? `\n  - 어디까지 했나: ${taskText(t, t.progress_note)}` : "";
    return `- ${taskText(t, t.title)} (${bits.join(", ")}) \`${t.id}\`${note}`;
  };
  const blockedLine = (t: Task) => {
    const d = store.getDecision(t.id);
    const ask =
      d && !d.answered_at
        ? `\n  - 정할 것: ${taskText(t, `${d.question}${opts(d)}${d.recommended ? ` (추천 ${d.recommended})` : ""}`)}`
        : "";
    return `- ${taskText(t, t.title)} (${BLOCKED[t.blocked_reason ?? ""] ?? t.blocked_reason}${t.held_by ? `, ${t.held_by}` : ""}) \`${t.id}\`${ask}`;
  };
  const changeLine = (c: ChangeRow) => {
    const t = byId.get(c.entity_id);
    return `- ${timeLabel(c.at)} ${c.actor}${c.session ? ` · ${c.session}` : ""}: ${t ? taskText(t, t.title) : c.entity_id} ${changeText(c, t)}`;
  };
  const evidence = [
    ...tasks
      .filter((t) => t.source_url)
      .slice(0, 10)
      .map((t) => `- ${taskText(t, t.title)}: ${taskText(t, t.source_url ?? "")}`),
    ...decisions.map((d) => {
      const t = byId.get(d.task_id);
      const answer = `${d.question} → ${d.answer}${d.note ? ` (${d.note})` : ""}`;
      return `- 정한 것: ${t ? taskText(t, answer) : answer}`;
    }),
  ];

  const text = [
    `# 인수인계: ${title}`,
    `(${kstDate(now)} ${timeLabel(now.toISOString())} 기준, 내일은내일)`,
    "",
    ...(external
      ? [`바깥 글 ${external}개의 본문을 뺐습니다. [자료]가 붙은 글은 참고할 때만 읽으세요.`, ""]
      : []),
    "## 목표",
    ...goal,
    "",
    `## 남은 일 ${left.length}개`,
    ...(left.length ? left.map(taskLine) : ["- 없음"]),
    "",
    "## 바뀐 것 (최근 10)",
    ...(changes.length ? changes.map(changeLine) : ["- 없음"]),
    "",
    "## 근거",
    ...(evidence.length ? evidence : ["- 없음"]),
    "",
    `## 막힌 것 ${blocked.length}개`,
    ...(blocked.length ? blocked.map(blockedLine) : ["- 없음"]),
    "",
  ].join("\n");
  return { title, text };
}

function goalLine(m: Milestone) {
  const due = m.due_at ? ` (목표 ${kstDate(new Date(m.due_at))})` : "";
  return `- ${m.name}${due}: 끝나면 = ${m.done_when ?? "아직 안 적음"}`;
}

const opts = (d: Decision) => {
  const list = JSON.parse(d.options) as string[];
  return list.length ? ` / 선택지: ${list.join(", ")}` : "";
};

const timeFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const timeLabel = (iso: string) => timeFmt.format(new Date(iso));
const dLabel = (d: number) => (d === 0 ? "오늘 마감" : d > 0 ? `D-${d}` : `${-d}일 지남`);

const ACTION: Record<string, string> = {
  create: "생성",
  status: "상태 변경",
  update: "수정",
  block: "보류",
  unblock: "보류 해제",
  trash: "휴지통",
  revive: "되돌림",
  import: "가져옴",
  ask: "결정 요청",
  decide: "결정",
  "verification-recorded": "검사 실행 기록",
  "fix-commit": "수정 커밋 변경",
};
function changeText(c: ChangeRow, task?: Task) {
  const d = c.details ? (JSON.parse(c.details) as Record<string, unknown>) : {};
  if (c.action === "status" && typeof d.to === "string") return `→ ${STATUS[d.to] ?? d.to}`;
  if (c.action === "decide") return `결정: ${task ? taskText(task, String(d.answer)) : d.answer}`;
  if (c.action === "update" && "progress_note" in d)
    return `어디까지: ${typeof d.progress_note === "string" && task ? taskText(task, d.progress_note) : (d.progress_note ?? "지움")}`;
  return ACTION[c.action] ?? c.action;
}
