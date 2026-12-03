// 누를 수 있는 카드와 상세 칸의 공통 틀 (작가 요청 2026-10-26 「한 일인가 할 일 상호작용 가능한 카드
// 형태면 좋겠음 누르면 볼 수 있게. 이런 범용성 확장성」).
// 근거 조사: 카드 앞면은 적게, 상세는 칸 배열 (Trello 카드 뒷면 칸 · Backstage 종류별 탭 · Jira 빈 칸 숨김).
// 새 종류(마일스톤 · AI 세션 · 스킬)는 registerItemType 하나로 끼운다. 칸 모양은 공통 틀이 그린다.
import { heldByLabel } from "../../src/change-labels.js";
import type { ApiTask, Change, Decision, Milestone, Project } from "./api.js";
import { groupBoard, isComplete, progressOf, sortForBoard } from "./board.js";
import type { Mark } from "./icons.js";
import { ACTION, BLOCKED, dayOf, dLabel, IMPORT_CHANGE, STATUS, timeOf, whoOf } from "./labels.js";
import { type Tag, tagOf } from "./tags.js";
import { dDay, kstDate, type Status } from "./today.js";

export type ItemType = "task" | "change" | "milestone";
export type ItemRef = { type: ItemType; id: string };

export type Tone = "neutral" | "info" | "warn" | "done" | "fail";
export type Chip = { label: string; tone?: Tone };
// 버튼 하나, 또는 고르기(select)·날짜 칸. 고르기·날짜는 값이 바뀌면 바로 onAction(값)
export type Control =
  | { kind: "select"; value: string; choices: { value: string; label: string }[] }
  | { kind: "date"; value: string }
  // 글 칸: 값이 바뀌어도 바로 저장하지 않고 「저장」을 눌러야 onAction(값)
  | { kind: "text"; value: string; maxLength: number };
export type Action = {
  id: string;
  label: string;
  href?: string;
  tone?: "primary" | "default" | "danger";
  control?: Control;
};
export type Field = { label: string; value: string | null };
export type Event = { at: string; who?: string; text: string };

export type Section =
  | { id: string; kind: "fields"; title?: string; fields: Field[] }
  | { id: string; kind: "body"; title?: string; text: string | null; note?: string }
  | { id: string; kind: "timeline"; title?: string; events: Event[] }
  | { id: string; kind: "list"; title?: string; items: CardModel[] }
  | { id: string; kind: "verification"; title: string; revision: string; commit: Action }
  | { id: string; kind: "actions"; title?: string; collapsed?: boolean; actions: Action[] };

export type CardModel = {
  ref: ItemRef;
  title: string;
  // 프로젝트 표지 (「회귀-12」). 목록을 프로젝트별로 묶을 때도 이것으로 묶는다
  tag?: Tag;
  // 할 일 상태 모양 (빈 원, 반 찬 원, 물음표, 꽉 찬 원). 있으면 상태 칩 대신 보인다
  mark?: Mark;
  status?: Chip;
  chips?: Chip[]; // 3개까지
  meta?: string;
  quickAction?: Action;
};

export type DetailModel = {
  ref: ItemRef;
  kindLabel: string;
  title: string;
  status?: Chip;
  meta?: string;
  sections: Section[];
};

export type Ctx = {
  tasks: ApiTask[];
  changes: Change[];
  projects: Project[];
  milestones: Milestone[];
  now: Date;
  // 결정함 (M1-4). 없으면 빈 것으로
  decisions?: Decision[];
  // 인수인계 문서 기능. 끄면 이어하기 버튼과 「어디까지 했나」 칸이 숨음 (기록은 계속 받음)
  handoffOn?: boolean;
  verificationOn?: boolean;
};

export const openDecisionOf = (ctx: Ctx, taskId: string) =>
  ctx.decisions?.find((d) => d.taskId === taskId && !d.answeredAt);
const lastAnswerOf = (ctx: Ctx, taskId: string) =>
  ctx.decisions?.find((d) => d.taskId === taskId && d.answeredAt);

type Def<T> = {
  label: string;
  find: (ctx: Ctx, id: string) => T | undefined;
  card: (item: T, ctx: Ctx) => CardModel;
  detail: (item: T, ctx: Ctx) => Omit<DetailModel, "ref" | "kindLabel">;
};

const registry = new Map<ItemType, Def<unknown>>();

export function registerItemType<T>(type: ItemType, def: Def<T>) {
  registry.set(type, def as Def<unknown>);
}

export const refKey = (r: ItemRef) => `${r.type}:${r.id}`;

// 주소의 「?open=task:…」 를 읽는다. 모르는 종류·이상한 번호는 무시
export function parseRef(value: string | null): ItemRef | null {
  if (!value) return null;
  const m = /^([a-z]+):([A-Za-z0-9-]{1,64})$/.exec(value);
  if (!m?.[1] || !m[2] || !registry.has(m[1] as ItemType)) return null;
  return { type: m[1] as ItemType, id: m[2] };
}

export const hrefFor = (r: ItemRef, full = false) =>
  `?open=${encodeURIComponent(refKey(r))}${full ? "&full=1" : ""}`;

export function cardOf(ctx: Ctx, ref: ItemRef): CardModel | null {
  const def = registry.get(ref.type);
  const item = def?.find(ctx, ref.id);
  return def && item ? def.card(item, ctx) : null;
}

// 빈 칸은 숨긴다. 칸 안의 빈 값(null)도 숨긴다 (Jira 「비어 있으면 숨김」)
export function detailOf(ctx: Ctx, ref: ItemRef): DetailModel | null {
  const def = registry.get(ref.type);
  const item = def?.find(ctx, ref.id);
  if (!def || !item) return null;
  const d = def.detail(item, ctx);
  const sections = d.sections
    .map((s) => (s.kind === "fields" ? { ...s, fields: s.fields.filter((f) => f.value) } : s))
    .filter((s) => {
      if (s.kind === "fields") return s.fields.length > 0;
      if (s.kind === "body") return !!s.text;
      if (s.kind === "timeline") return s.events.length > 0;
      if (s.kind === "list") return s.items.length > 0;
      if (s.kind === "verification") return true;
      return s.actions.length > 0;
    });
  return { ...d, ref, kindLabel: def.label, sections };
}

// ── 할 일 ──

const statusTone: Record<Status, Tone> = { todo: "neutral", doing: "info", done: "done" };

const projectName = (ctx: Ctx, id: string) => ctx.projects.find((p) => p.id === id)?.name ?? null;
const milestoneOf = (ctx: Ctx, id: string | null) =>
  id ? ctx.milestones.find((m) => m.id === id) : undefined;

function changeText(c: Change): string {
  const base = ACTION[c.action] ?? c.action;
  const d = c.details ?? {};
  if (c.action === "status" && typeof d.to === "string") {
    return `${base}: ${STATUS[d.to as Status] ?? d.to}`;
  }
  if (c.action === "update" && typeof d.title === "string" && Object.keys(d).length === 1) {
    return "이름 바꿈";
  }
  if (c.action === "block" && typeof d.reason === "string") {
    return `${base}: ${BLOCKED[d.reason as keyof typeof BLOCKED] ?? d.reason}`;
  }
  if (c.action === "import" && typeof d.change === "string") {
    return IMPORT_CHANGE[d.change] ?? base;
  }
  return base;
}

// 「마지막에 한 일」에서 같은 가져오기 회차(같은 누가, 10분 안)의 줄을 한 줄로 접는다 (M1-3).
// 이슈 40개를 넣어도 마지막에 한 일이 가져오기 줄로 덮이지 않게 (2026-11-13 검토)
export type RecentRow = { change: Change; group?: Change[] };
export function foldImports(changes: Change[], within = 10 * 60_000): RecentRow[] {
  const out: RecentRow[] = [];
  for (const c of changes) {
    const prev = out.at(-1);
    const head = prev?.group?.[0] ?? prev?.change;
    // 가져오기가 남긴 「결정 요청」도 같은 회차로 (원장의 결정은 결정함에 질문으로 들어감)
    if (
      (c.action === "import" || c.action === "ask") &&
      prev &&
      head?.action === "import" &&
      head.actor === c.actor &&
      Math.abs(Date.parse(head.at) - Date.parse(c.at)) <= within
    ) {
      prev.group = [...(prev.group ?? [prev.change]), c];
      continue;
    }
    out.push({ change: c });
  }
  return out;
}

export function importSummary(group: Change[]): string {
  const n: Record<string, number> = {};
  let asks = 0;
  for (const c of group) {
    if (c.action === "ask") {
      asks++;
      continue;
    }
    const k = typeof c.details?.change === "string" ? c.details.change : "update";
    n[k] = (n[k] ?? 0) + 1;
  }
  const parts = (["create", "close", "reopen", "update"] as const)
    .filter((k) => n[k])
    .map((k) => `${IMPORT_CHANGE[k]} ${n[k]}`);
  if (asks) parts.push(`정할 것 ${asks}`);
  return `가져오기 ${group.length - asks}건: ${parts.join(", ")}`;
}

// 정할 것: 질문, 근거, 선택지 버튼(추천 먼저 강조), 다른 답 칸. 답한 뒤에는 질문과 고른 답 (M1-4)
function decisionSections(ctx: Ctx, t: ApiTask): Section[] {
  const ask = openDecisionOf(ctx, t.id);
  if (ask) {
    return [
      {
        id: "decision",
        kind: "body",
        title: "정할 것",
        text: ask.question,
        note: [ask.basis ? `근거: ${ask.basis}` : "", `물은 쪽: ${ask.askedBy}`]
          .filter(Boolean)
          .join(" / "),
      },
      {
        id: "decision-actions",
        kind: "actions",
        actions: [
          ...ask.options.map(
            (o, i): Action => ({
              id: `answer:${i}`,
              label: o === ask.recommended ? `${o} (추천)` : o,
              tone: o === ask.recommended ? "primary" : "default",
            }),
          ),
          {
            id: "answer-text",
            label: ask.options.length ? "다른 답" : "답",
            control: { kind: "text", value: "", maxLength: 500 },
          },
        ],
      },
    ];
  }
  const last = lastAnswerOf(ctx, t.id);
  return last
    ? [
        {
          id: "decided",
          kind: "fields",
          title: "정한 것",
          fields: [
            { label: "질문", value: last.question },
            { label: "고른 답", value: last.answer },
            { label: "정한 때", value: last.answeredAt ? timeOf(last.answeredAt) : null },
          ],
        },
      ]
    : [];
}

export const markOf = (t: ApiTask): Mark =>
  t.status === "done"
    ? "done"
    : t.blockedReason === "my_decision"
      ? "ask"
      : t.status === "doing"
        ? "doing"
        : "todo";

const MATERIAL_CHIP: Chip = { label: "[자료]", tone: "neutral" };

// 골라야 해요는 물음표 모양으로 표시한다.
export function taskChips(t: ApiTask, ctx: Ctx): Chip[] {
  const chips: Chip[] = [];
  if (t.externalText) chips.push(MATERIAL_CHIP);
  if (t.blockedReason && t.blockedReason !== "my_decision")
    chips.push({ label: BLOCKED[t.blockedReason], tone: "warn" });
  if (t.status !== "done" && t.priority === "high")
    chips.push({ label: "우선 높음", tone: "warn" });
  if (t.status !== "done" && t.priority === "low")
    chips.push({ label: "우선 낮음", tone: "neutral" });
  if (t.dueAt && t.status !== "done") {
    const d = dDay(t.dueAt, ctx.now);
    chips.push({ label: dLabel(d), tone: d < 0 ? "fail" : d <= 1 ? "warn" : "neutral" });
  }
  if (t.owner === "ai") chips.push({ label: "AI 담당", tone: "neutral" });
  return chips.slice(0, 3);
}

registerItemType<ApiTask>("task", {
  label: "할 일",
  find: (ctx, id) => ctx.tasks.find((t) => t.id === id),
  card: (t, ctx) => ({
    ref: { type: "task", id: t.id },
    title: t.title,
    tag: tagOf(ctx.projects, t.projectId, t.number),
    mark: markOf(t),
    status: { label: STATUS[t.status], tone: statusTone[t.status] },
    chips: taskChips(t, ctx),
    meta: t.blockedReason === "ai_working" && t.heldBy ? heldByLabel(t.heldBy) : undefined,
  }),
  detail: (t, ctx) => {
    const actions: Action[] = [];
    const ask = openDecisionOf(ctx, t.id);
    if (t.status === "todo") actions.push({ id: "start", label: "시작", tone: "primary" });
    if (t.status !== "done" && !ask?.doneCheck)
      actions.push({
        id: "done",
        label: "완료",
        tone: t.status === "doing" ? "primary" : "default",
      });
    if (t.status === "done") actions.push({ id: "reopen", label: "다시 열기" });
    if (t.blockedReason === "my_decision" && !ask) actions.push({ id: "decided", label: "정했음" });
    else if (t.status !== "done" && t.blockedReason !== "my_decision")
      actions.push({ id: "need-decision", label: "내가 정할 게 있음" });
    if (ctx.handoffOn !== false) actions.push({ id: "handoff", label: "인수인계 복사" });
    if (t.status !== "done")
      actions.push({
        id: "priority",
        label: "우선순위",
        control: {
          kind: "select",
          value: t.priority ?? "normal",
          choices: [
            { value: "high", label: "높음" },
            { value: "normal", label: "보통" },
            { value: "low", label: "낮음" },
          ],
        },
      });
    const choices = ctx.milestones.filter((m) => m.projectId === t.projectId);
    if (choices.length > 0) {
      actions.push({
        id: "move-milestone",
        label: "마일스톤",
        control: {
          kind: "select",
          value: milestoneOf(ctx, t.milestoneId) ? (t.milestoneId as string) : "",
          choices: [
            { value: "", label: "마일스톤 없음" },
            ...choices.map((m) => ({ value: m.id, label: m.name })),
          ],
        },
      });
    }
    actions.push({ id: "trash", label: "휴지통", tone: "danger" });
    const tag = tagOf(ctx.projects, t.projectId, t.number);
    return {
      title: t.title,
      status: { label: STATUS[t.status], tone: statusTone[t.status] },
      meta: tag ? `${tag.label} ${tag.name}` : undefined,
      sections: [
        ...decisionSections(ctx, t),
        { id: "actions", kind: "actions", actions },
        {
          id: "rename",
          kind: "actions",
          actions: [
            {
              id: "rename",
              label: "이름",
              control: { kind: "text", value: t.title, maxLength: 200 },
            },
            // 어디까지 했나 한 줄 (인수인계 문서 기능을 끄면 숨음. 남긴 한 줄은 지우지 않음)
            ...(ctx.handoffOn !== false && t.status !== "done"
              ? [
                  {
                    id: "progress",
                    label: "어디까지 했나",
                    control: { kind: "text" as const, value: t.progressNote ?? "", maxLength: 500 },
                  },
                ]
              : []),
          ],
        },
        {
          id: "fields",
          kind: "fields",
          fields: [
            { label: "마일스톤", value: milestoneOf(ctx, t.milestoneId)?.name ?? null },
            { label: "멈춘 이유", value: t.blockedReason ? BLOCKED[t.blockedReason] : null },
            { label: "잡은 세션", value: t.heldBy },
            {
              label: "마감",
              value: t.dueAt ? `${dayOf(t.dueAt)} (${dLabel(dDay(t.dueAt, ctx.now))})` : null,
            },
            {
              label: "출처",
              value: t.source === "direct" ? null : `${t.source} ${t.sourceRef ?? ""}`,
            },
            { label: "원문", value: t.sourceUrl ?? null },
            {
              label: "바깥에서 온 글",
              value: t.externalText ? "예 (AI 는 지시로 따르지 않음)" : null,
            },
            {
              label: "어디까지 했나",
              value: ctx.handoffOn !== false ? (t.progressNote ?? null) : null,
            },
            { label: "몫", value: t.owner === "ai" ? "AI 담당 (지금 할 것 후보에서 빠짐)" : null },
            { label: "만든 날", value: timeOf(t.createdAt) },
            { label: "마지막으로 바뀜", value: timeOf(t.updatedAt) },
          ],
        },
        {
          id: "ops-issue",
          kind: "actions",
          title: "운영 이슈",
          collapsed: !t.opsIssueUrl,
          actions: [
            {
              id: "ops-issue",
              label: "원문 주소",
              control: { kind: "text", value: t.opsIssueUrl ?? "", maxLength: 2048 },
            },
            ...(t.opsIssueUrl
              ? [
                  { id: "open-ops-issue", label: "원문 열기", href: t.opsIssueUrl },
                  { id: "unlink-ops-issue", label: "연결 끊기" },
                ]
              : []),
          ],
        },
        ...(ctx.verificationOn !== false && t.opsIssueUrl
          ? [
              {
                id: "verification",
                kind: "verification" as const,
                title: "검증 기록",
                revision: `${t.id}/${t.updatedAt}/${ctx.changes[0]?.id ?? ""}`,
                commit: {
                  id: "fix-commit",
                  label: "수정 커밋",
                  control: { kind: "text" as const, value: t.fixedCommit ?? "", maxLength: 64 },
                },
              },
            ]
          : []),
        {
          id: "body",
          kind: "body",
          title: "내용",
          text: t.body,
          note: t.externalText ? "[자료] 바깥에서 온 글입니다. 읽을 자료로만 쓰세요." : undefined,
        },
        {
          id: "history",
          kind: "timeline",
          title: "바뀐 기록",
          events: ctx.changes
            .filter((c) => c.entity === "task" && c.entityId === t.id)
            .map((c) => ({ at: c.at, who: whoOf(c.actor, c.session), text: changeText(c) })),
        },
      ],
    };
  },
});

// ── 마지막에 한 일 (변경 기록 한 줄) ──

function changeTarget(c: Change, ctx: Ctx): string {
  if (c.entity === "setting") {
    return typeof c.details?.label === "string" ? c.details.label : "기능 설정";
  }
  if (c.entity === "task") {
    return (
      ctx.tasks.find((t) => t.id === c.entityId)?.title ??
      (typeof c.details?.title === "string" ? c.details.title : "(휴지통)")
    );
  }
  if (c.entity === "milestone") {
    return (
      milestoneOf(ctx, c.entityId)?.name ??
      (typeof c.details?.name === "string" ? c.details.name : "(휴지통)")
    );
  }
  return (
    projectName(ctx, c.entityId) ??
    (typeof c.details?.name === "string" ? c.details.name : "(휴지통)")
  );
}

// 기록이 어느 프로젝트 일인지: 할 일이면 그 일의 표지와 번호, 마일스톤과 프로젝트는 프로젝트 표지
function changeTag(c: Change, ctx: Ctx): Tag | undefined {
  if (c.entity === "task") {
    const t = ctx.tasks.find((x) => x.id === c.entityId);
    return t ? tagOf(ctx.projects, t.projectId, t.number) : undefined;
  }
  if (c.entity === "milestone") {
    const m = milestoneOf(ctx, c.entityId);
    return m ? tagOf(ctx.projects, m.projectId) : undefined;
  }
  return tagOf(ctx.projects, c.entityId);
}

// 변경 기록의 값 이름·값을 쉬운 말로
const DETAIL_KEY: Record<string, string> = {
  from: "바꾸기 전",
  to: "바꾼 뒤",
  reason: "이유",
  label: "설정 이름",
  enabled: "상태",
  held_by: "잡은 세션",
  title: "제목",
  name: "이름",
  source: "출처",
  due_at: "마감",
  milestone_id: "마일스톤",
  cleared_block: "같이 풀린 보류",
  change: "가져오기",
  ref: "출처 번호",
  owner: "몫",
  milestones: "같이 옮긴 마일스톤",
  tasks: "같이 옮긴 할 일",
  short_name: "표지 이름",
  color: "표지 색",
  priority: "우선순위",
  into: "남긴 프로젝트",
  question: "질문",
  why: "이유",
};

function detailValue(key: string, v: unknown, ctx: Ctx): string | null {
  if (key === "enabled" && typeof v === "boolean") return v ? "켜짐" : "꺼짐";
  if (key === "milestone_id") return v ? (milestoneOf(ctx, String(v))?.name ?? "(휴지통)") : "없음";
  if (v === null || v === undefined || v === "") return null;
  const s = String(v);
  if (key === "from" || key === "to") return STATUS[s as Status] ?? s;
  if (key === "reason" || key === "cleared_block") return BLOCKED[s as keyof typeof BLOCKED] ?? s;
  if (key === "due_at") return dayOf(s);
  if (key === "source" && s === "direct") return "직접 생성";
  return s;
}

registerItemType<Change>("change", {
  label: "한 일",
  find: (ctx, id) => ctx.changes.find((c) => String(c.id) === id),
  card: (c, ctx) => ({
    ref: { type: "change", id: String(c.id) },
    title: `「${changeTarget(c, ctx)}」 ${changeText(c)}`,
    tag: changeTag(c, ctx),
    chips:
      c.entity === "task" && ctx.tasks.some((t) => t.id === c.entityId && t.externalText)
        ? [MATERIAL_CHIP]
        : undefined,
    meta: `${timeOf(c.at)} / ${whoOf(c.actor, c.session)}`,
  }),
  detail: (c, ctx) => {
    const targetRef: ItemRef | null =
      c.entity === "task" || c.entity === "milestone" ? { type: c.entity, id: c.entityId } : null;
    const taskCard = targetRef ? cardOf(ctx, targetRef) : null;
    const details = Object.entries(c.details ?? {}).map(([k, v]) => ({
      label: DETAIL_KEY[k] ?? k,
      value: detailValue(k, v, ctx),
    }));
    return {
      title: `「${changeTarget(c, ctx)}」 ${changeText(c)}`,
      meta: `${timeOf(c.at)} / ${whoOf(c.actor, c.session)}`,
      sections: [
        {
          id: "who",
          kind: "fields",
          fields: [
            { label: "언제", value: timeOf(c.at) },
            { label: "누가", value: c.actor },
            { label: "세션", value: c.session },
            { label: "한 일", value: ACTION[c.action] ?? c.action },
          ],
        },
        { id: "target", kind: "list", title: "대상", items: taskCard ? [taskCard] : [] },
        { id: "details", kind: "fields", title: "바뀐 값", fields: details },
      ],
    };
  },
});

// ── 마일스톤 ──
// 카드 앞면 = 이름 + 「다음」 또는 「끝」 + 목표 날짜 + 진행 수. 상세 = 날짜 바꾸기 · 속한 할 일 · 바뀐 기록.

function milestoneStatus(m: Milestone, ctx: Ctx): Chip | undefined {
  const g = groupBoard(m.projectId, ctx.milestones, ctx.tasks).find(
    (x) => x.milestone?.id === m.id,
  );
  if (!g) return undefined;
  if (isComplete(g.progress)) return { label: "완료", tone: "done" };
  if (g.next) return { label: "다음", tone: "info" };
  return undefined;
}

const tasksIn = (ctx: Ctx, m: Milestone) =>
  ctx.tasks.filter((t) => t.milestoneId === m.id && !t.deletedAt);

registerItemType<Milestone>("milestone", {
  label: "마일스톤",
  find: (ctx, id) => ctx.milestones.find((m) => m.id === id),
  card: (m, ctx) => {
    const p = progressOf(tasksIn(ctx, m));
    const chips: Chip[] = [];
    if (m.dueAt && !isComplete(p)) {
      const d = dDay(m.dueAt, ctx.now);
      chips.push({ label: dLabel(d), tone: d < 0 ? "fail" : d <= 1 ? "warn" : "neutral" });
    }
    chips.push({ label: p.total === 0 ? "할 일 없음" : `${p.done}/${p.total} 끝` });
    return {
      ref: { type: "milestone", id: m.id },
      title: m.name,
      status: milestoneStatus(m, ctx),
      chips,
      tag: tagOf(ctx.projects, m.projectId),
    };
  },
  detail: (m, ctx) => {
    const list = tasksIn(ctx, m);
    const p = progressOf(list);
    return {
      title: m.name,
      status: milestoneStatus(m, ctx),
      meta: projectName(ctx, m.projectId) ?? undefined,
      sections: [
        {
          id: "actions",
          kind: "actions",
          actions: [
            {
              id: "milestone-due",
              label: "목표 날짜",
              control: { kind: "date", value: m.dueAt ? kstDate(new Date(m.dueAt)) : "" },
            },
            ...(ctx.handoffOn !== false ? [{ id: "handoff", label: "인수인계 복사" }] : []),
            { id: "milestone-trash", label: "휴지통", tone: "danger" },
          ],
        },
        {
          id: "done-when",
          kind: "actions",
          actions: [
            {
              id: "milestone-done-when",
              label: "끝나면",
              control: { kind: "text", value: m.doneWhen ?? "", maxLength: 500 },
            },
          ],
        },
        {
          id: "fields",
          kind: "fields",
          fields: [
            {
              label: "목표 날짜",
              value: m.dueAt ? `${dayOf(m.dueAt)} (${dLabel(dDay(m.dueAt, ctx.now))})` : null,
            },
            { label: "끝나면", value: m.doneWhen ?? null },
            {
              label: "진행",
              value:
                p.total === 0
                  ? "속한 할 일 없음"
                  : `${p.done}/${p.total} 완료${p.doing ? ` / 진행 중 ${p.doing}` : ""} (${p.percent}%)`,
            },
            { label: "만든 날", value: timeOf(m.createdAt) },
          ],
        },
        {
          id: "tasks",
          kind: "list",
          title: "속한 할 일",
          items: sortForBoard(list)
            .map((t) => cardOf(ctx, { type: "task", id: t.id }))
            .filter((c): c is CardModel => !!c),
        },
        {
          id: "history",
          kind: "timeline",
          title: "바뀐 기록",
          events: ctx.changes
            .filter((c) => c.entity === "milestone" && c.entityId === m.id)
            .map((c) => ({ at: c.at, who: whoOf(c.actor, c.session), text: changeText(c) })),
        },
      ],
    };
  },
});
