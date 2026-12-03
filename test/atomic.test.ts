// S1 저장 경계: 할 일과 「누가 만들었나」 기록은 함께 저장되거나 함께 취소된다.
// 기록 저장에 일부러 실패를 넣어(데이터베이스 트리거) 할 일만 남는 상태가 없는지 본다.
import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createKey } from "../src/auth.js";
import { openDb } from "../src/db/connection.js";
import { Store } from "../src/db/store.js";

let db: Database.Database;
let app: FastifyInstance;
let key: string;

const count = (table: string, where = "1=1") =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;

// 할 일 생성 기록만 실패시킨다. 프로젝트 기록 등 다른 기록은 그대로 둔다.
const breakTaskLog = () =>
  db.exec(`CREATE TRIGGER fail_task_log BEFORE INSERT ON change_log
           WHEN NEW.entity = 'task' AND NEW.action = 'create'
           BEGIN SELECT RAISE(ABORT, '기록 저장 실패 주입'); END`);

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db });
  key = createKey(db, "author");
});

async function newProject() {
  const res = await app.inject({
    method: "POST",
    url: "/v1/projects",
    headers: { authorization: `Bearer ${key}` },
    payload: { name: "시험 프로젝트" },
  });
  return res.json().id as string;
}

describe("할 일 만들기: 할 일과 기록은 한 묶음", () => {
  it("대조: 실패를 넣지 않으면 할 일 1개, 기록 1줄", async () => {
    const projectId = await newProject();
    new Store(db).createTask("author", { projectId, title: "정상" });
    expect(count("tasks")).toBe(1);
    expect(count("change_log", "entity='task' AND action='create'")).toBe(1);
  });

  it("저장소 직접 호출: 기록이 실패하면 할 일도 남지 않는다", async () => {
    const projectId = await newProject();
    breakTaskLog();
    expect(() => new Store(db).createTask("author", { projectId, title: "반쪽" })).toThrow();
    expect(count("tasks")).toBe(0);
  });

  it("주소 호출, 재시도 열쇠 없이: 실패로 답하고 할 일이 남지 않는다", async () => {
    const projectId = await newProject();
    breakTaskLog();
    const res = await app.inject({
      method: "POST",
      url: "/v1/tasks",
      headers: { authorization: `Bearer ${key}` },
      payload: { projectId, title: "반쪽" },
    });
    expect(res.statusCode).toBe(500);
    expect(count("tasks")).toBe(0);
  });

  it("주소 호출, 재시도 열쇠 있이: 실패로 답하고 할 일도 재시도 응답도 남지 않는다", async () => {
    const projectId = await newProject();
    breakTaskLog();
    const res = await app.inject({
      method: "POST",
      url: "/v1/tasks",
      headers: { authorization: `Bearer ${key}`, "idempotency-key": "s1-atomic-1" },
      payload: { projectId, title: "반쪽" },
    });
    expect(res.statusCode).toBe(500);
    expect(count("tasks")).toBe(0);
    expect(count("idempotency_keys")).toBe(0);
  });
});

// M1-2: 프로젝트 휴지통과 되살리기는 프로젝트, 마일스톤, 할 일, 기록 네 곳을 한 번에 바꾼다.
// 기록이 실패하면 아무것도 바뀌지 않아야 한다 (안의 할 일만 휴지통에 들어간 반쪽 상태가 없게).
describe("프로젝트 휴지통과 되살리기: 네 곳이 한 묶음", () => {
  const breakProjectLog = (action: "trash" | "revive") =>
    db.exec(`CREATE TRIGGER fail_project_log BEFORE INSERT ON change_log
             WHEN NEW.entity = 'project' AND NEW.action = '${action}'
             BEGIN SELECT RAISE(ABORT, '기록 저장 실패 주입'); END`);
  const setup = async () => {
    const projectId = await newProject();
    const s = new Store(db);
    const m = s.createMilestone("author", projectId, "목표");
    s.createTask("author", { projectId, milestoneId: m, title: "할 일" });
    return { s, projectId };
  };

  it("대조: 실패를 넣지 않으면 넣고 되살리기가 모두 됨", async () => {
    const { s, projectId } = await setup();
    s.trashProject("author", projectId);
    expect(count("tasks", "deleted_at IS NOT NULL")).toBe(1);
    s.reviveProject("author", projectId);
    expect(count("tasks", "deleted_at IS NULL")).toBe(1);
  });

  it("휴지통 기록이 실패하면 프로젝트도 안의 것도 그대로 살아 있음", async () => {
    const { s, projectId } = await setup();
    breakProjectLog("trash");
    expect(() => s.trashProject("author", projectId)).toThrow();
    expect(count("projects", "deleted_at IS NULL")).toBe(1);
    expect(count("milestones", "deleted_at IS NULL AND trashed_with IS NULL")).toBe(1);
    expect(count("tasks", "deleted_at IS NULL AND trashed_with IS NULL")).toBe(1);
  });

  it("되살리기 기록이 실패하면 프로젝트도 안의 것도 휴지통에 그대로", async () => {
    const { s, projectId } = await setup();
    s.trashProject("author", projectId);
    breakProjectLog("revive");
    expect(() => s.reviveProject("author", projectId)).toThrow();
    expect(count("projects", "deleted_at IS NOT NULL")).toBe(1);
    expect(count("milestones", `trashed_with = '${projectId}'`)).toBe(1);
    expect(count("tasks", `trashed_with = '${projectId}'`)).toBe(1);
  });
});

// M2-1 사람 확인 대기: 확인 질문, 멈춤, 「끝냈다고 보고」 기록은 한 묶음. 기록이 실패하면 질문도 멈춤도 남지 않는다
describe("AI 가 외부 입력 할 일을 끝낼 때: 질문과 기록은 한 묶음", () => {
  const ai = { actor: "claude", session: null, kind: "ai" as const };
  const setup = async () => {
    const projectId = await newProject();
    const s = new Store(db);
    const id = s.createTask("author", {
      projectId,
      title: "외부",
      source: "github",
      sourceRef: "x#1",
    });
    return { s, id };
  };

  it("대조: 실패를 넣지 않으면 질문 1개, 멈춤, 기록 1줄", async () => {
    const { s, id } = await setup();
    s.updateTask(ai, id, { status: "done" });
    expect(count("decisions", "kind='done_check'")).toBe(1);
    expect(s.getTask(id)?.blocked_reason).toBe("my_decision");
    expect(count("change_log", "action='done-claimed'")).toBe(1);
  });

  it("기록이 실패하면 질문도 멈춤도 남지 않는다", async () => {
    const { s, id } = await setup();
    db.exec(`CREATE TRIGGER fail_claim BEFORE INSERT ON change_log
             WHEN NEW.action = 'done-claimed'
             BEGIN SELECT RAISE(ABORT, '기록 저장 실패 주입'); END`);
    expect(() => s.updateTask(ai, id, { status: "done", title: "고친 제목" })).toThrow();
    expect(count("decisions")).toBe(0);
    const t = s.getTask(id);
    expect(t?.blocked_reason).toBeNull();
    expect(t?.status).toBe("todo");
    expect(t?.title).toBe("외부");
  });
});

it("수정 커밋은 변경 기록 저장이 실패하면 돌아가고 다시 시도할 수 있다", async () => {
  const store = new Store(db);
  const who = { actor: "author", kind: "human" } as const;
  const id = store.createTask(who, { projectId: await newProject(), title: "수정 커밋" });
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  store.setOpsIssue(who, id, "https://ops.example.test/incidents/1");
  store.setFixCommit(who, id, first);
  const before = store.getTask(id);
  const filter = { entity: "task", entityId: id, action: "fix-commit" } as const;
  const records = store.listChanges(filter);

  db.exec(`CREATE TRIGGER fail_fix_commit_log BEFORE INSERT ON change_log
           WHEN NEW.entity = 'task' AND NEW.action = 'fix-commit'
           BEGIN SELECT RAISE(ABORT, '기록 저장 실패 주입'); END`);
  expect(() => store.setFixCommit(who, id, second)).toThrow("기록 저장 실패 주입");
  expect(store.getTask(id)).toEqual(before);
  expect(store.listChanges(filter)).toEqual(records);

  db.exec("DROP TRIGGER fail_fix_commit_log");
  store.setFixCommit(who, id, second);
  expect(store.getTask(id)?.fix_commit).toBe(second);
  expect(store.listChanges(filter)).toHaveLength(records.length + 1);
});
