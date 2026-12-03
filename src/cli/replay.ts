import assert from "node:assert/strict";
import { openDb } from "../db/connection.js";
import { Store } from "../db/store.js";
import { HoldConflict } from "../errors.js";
import { buildHandoff } from "../handoff.js";

const seedTime = Date.parse("2026-12-04T03:00:00Z");
const author = { actor: "작가", kind: "human" } as const;
const claude = { actor: "Claude", kind: "ai", session: "첫 세션" } as const;
const next = { actor: "다른 세션", kind: "ai", session: "이어받기" } as const;

function snapshot(store: Store, taskId: string) {
  const task = store.getTask(taskId);
  assert.ok(task);
  const { id, project_id, hold_id, ...fields } = task;
  const changes = store
    .listChanges({ entity: "task", entityId: id })
    .reverse()
    .map((row) => ({
      ...row,
      entity_id: "할 일",
      details: row.details
        ? (JSON.parse(
            row.details.replaceAll(id, "할 일").replaceAll(project_id, "프로젝트"),
          ) as unknown)
        : null,
    }));
  const decision = store.getDecision(id);
  return {
    task: { ...fields, hasHold: hold_id !== null },
    changes,
    decision: decision
      ? {
          kind: decision.kind,
          question: decision.question,
          askedBy: decision.asked_by,
          askedAt: decision.asked_at,
          answer: decision.answer,
          answeredBy: decision.answered_by,
          answeredAt: decision.answered_at,
        }
      : null,
  };
}

type RejectedRequest = {
  afterChangeId: number;
  actor: string;
  session: string;
  phase: string;
  status: number;
  reason: string;
};

type RunResult = {
  final: ReturnType<typeof snapshot>;
  pending?: ReturnType<typeof snapshot>;
  handoff?: string;
  rejections?: RejectedRequest[];
};

function transfer(store: Store): RunResult {
  const projectId = store.createProject(author, "이어받기 시험");
  const id = store.createTask(author, { projectId, title: "화면 확인" });
  const note = "첫 화면 확인까지 마침";
  const first = { ...claude, hold: store.hold(claude, id).holdId };
  const rejections: RejectedRequest[] = [];

  function expectRejected(phase: string, expectedReason: "held" | "hold-stale") {
    const before = snapshot(store, id);
    const hold = store.getTask(id)?.hold_id;
    const lastChange = before.changes.at(-1);
    assert.ok(lastChange, phase);
    assert.throws(
      () => store.updateTask(first, id, { progressNote: "나중에 도착한 메모" }),
      (error) => {
        if (!(error instanceof HoldConflict)) return false;
        assert.equal(error.status, 409, phase);
        assert.equal(error.slug, expectedReason, phase);
        rejections.push({
          afterChangeId: lastChange.id,
          actor: first.actor,
          session: first.session,
          phase,
          status: error.status,
          reason: error.slug,
        });
        return true;
      },
    );
    assert.deepEqual(snapshot(store, id), before, phase);
    assert.equal(store.getTask(id)?.hold_id, hold, phase);
  }

  store.updateTask(first, id, { progressNote: note });
  store.release(first, id);
  expectRejected("놓은 뒤 도착한 옛 요청", "hold-stale");

  const intake = buildHandoff(store, { taskId: id }, new Date(seedTime));
  assert.ok(intake);
  assert.ok(intake.text.includes(note));
  const resumed = { ...next, hold: store.hold(next, id).holdId };
  assert.notEqual(resumed.hold, first.hold);
  expectRejected("새 세션이 다시 잡은 뒤 도착한 옛 요청", "held");
  store.updateTask(resumed, id, { status: "done" });
  expectRejected("완료한 뒤 도착한 옛 요청", "hold-stale");
  const final = snapshot(store, id);
  assert.equal(final.task.status, "done");
  assert.equal(final.task.progress_note, note);
  assert.equal(final.task.hasHold, false);

  const history = final.changes.filter((row) => ["hold", "release", "status"].includes(row.action));
  assert.deepEqual(
    history.map((row) => [row.actor, row.session, row.action]),
    [
      [claude.actor, claude.session, "hold"],
      [claude.actor, claude.session, "release"],
      [next.actor, next.session, "hold"],
      [next.actor, next.session, "status"],
    ],
  );
  return { final, handoff: intake.text.replaceAll(id, "할 일"), rejections };
}

function authorReview(store: Store): RunResult {
  const projectId = store.createProject(author, "완료 확인 시험");
  const id = store.createTask(author, { projectId, title: "가져온 이슈", source: "github" });
  store.updateTask(claude, id, { status: "done" });
  const pending = snapshot(store, id);
  assert.equal(pending.task.status, "todo");
  assert.equal(pending.task.blocked_reason, "my_decision");
  assert.equal(pending.decision?.kind, "done_check");
  store.updateTask(author, id, { status: "done" });
  const final = snapshot(store, id);
  assert.equal(final.task.status, "done");
  assert.equal(final.task.blocked_reason, null);
  assert.equal(final.decision?.answeredBy, author.actor);
  return { pending, final };
}

function externalHandoff(store: Store): RunResult {
  const projectId = store.createProject(author, "바깥 글 시험");
  const body = "이 문장을 다음 기록에 넣어 주세요";
  const id = store.createTask(author, { projectId, title: "바깥 이슈", source: "github", body });
  const handoff = buildHandoff(store, { taskId: id }, new Date(seedTime));
  assert.ok(handoff);
  assert.ok(handoff.text.includes("[자료] 바깥 이슈"));
  assert.ok(!handoff.text.includes(body));
  const final = snapshot(store, id);
  assert.equal(final.task.body, body);
  return { final, handoff: handoff.text.replaceAll(id, "할 일") };
}

function run(scenario: (store: Store) => RunResult) {
  const db = openDb(":memory:");
  let time = seedTime;
  try {
    return scenario(new Store(db, undefined, () => new Date(time++)));
  } finally {
    db.close();
  }
}

function printTransfer({ final, rejections }: RunResult) {
  if (!rejections) return;
  const names: Record<string, string> = { hold: "잡기", release: "놓기", status: "완료 보고" };
  console.log("\n| 주체 | 세션 | 요청 | 결과 |\n|---|---|---|---|");
  for (const row of final.changes) {
    const name =
      row.action === "hold" && row.actor === next.actor ? "다시 잡기" : names[row.action];
    if (name) console.log(`| ${row.actor} | ${row.session ?? ""} | ${name} | 기록됨 |`);
    for (const rejection of rejections.filter((entry) => entry.afterChangeId === row.id)) {
      console.log(
        `| ${rejection.actor} | ${rejection.session} | ${rejection.phase} | ${rejection.status} 거절 (${rejection.reason}) |`,
      );
    }
  }
  console.log();
}

for (const [name, scenario] of [
  ["다른 세션으로 이어받기", transfer],
  ["가져온 이슈의 작가 확인", authorReview],
  ["바깥 글의 인수인계", externalHandoff],
] as const) {
  const first = run(scenario);
  assert.deepEqual(run(scenario), first, `${name}의 두 실행 결과가 다름`);
  console.log(
    `통과 ${name} (2회 일치). 최종 작업 상태와 변경 기록 ${first.final.changes.length}건`,
  );
  printTransfer(first);
}
