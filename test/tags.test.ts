// 프로젝트 표지와 일 번호 (0.9.0, 마이그레이션 013)
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createKey } from "../src/auth.js";
import { openDb } from "../src/db/connection.js";
import { migrateDownOne, migrateUp } from "../src/db/migrate.js";
import { Store } from "../src/db/store.js";

let db: Database.Database;
let s: Store;
const me = { actor: "author", session: null, kind: "human" as const };
const seq = (id: string) => s.getTask(id, { includeTrashed: true })?.seq;

beforeEach(() => {
  db = openDb(":memory:");
  s = new Store(db);
});

describe("일 번호", () => {
  it("프로젝트마다 1부터, 휴지통에 넣어도 번호는 다시 쓰지 않음", () => {
    const a = s.createProject(me, "a");
    const b = s.createProject(me, "b");
    const a1 = s.createTask(me, { projectId: a, title: "1" });
    const b1 = s.createTask(me, { projectId: b, title: "1" });
    const a2 = s.createTask(me, { projectId: a, title: "2" });
    expect([seq(a1), seq(a2), seq(b1)]).toEqual([1, 2, 1]);
    s.trash(me, a2);
    const a3 = s.createTask(me, { projectId: a, title: "3" });
    expect(seq(a3)).toBe(3);
  });

  it("합치면 옮긴 일은 남길 쪽 번호를 이어서 받고, 휴지통 일은 그대로", () => {
    const from = s.createProject(me, "from");
    const into = s.createProject(me, "into");
    s.createTask(me, { projectId: into, title: "i1" });
    const f1 = s.createTask(me, { projectId: from, title: "f1" });
    const f2 = s.createTask(me, { projectId: from, title: "f2" });
    const gone = s.createTask(me, { projectId: from, title: "버림" });
    s.trash(me, gone);
    s.mergeProjects(me, from, into);
    expect([seq(f1), seq(f2)]).toEqual([2, 3]);
    expect(s.getTask(gone, { includeTrashed: true })).toMatchObject({ project_id: from, seq: 3 });
  });

  it("마이그레이션 013 은 만든 순서대로 번호를 채움", () => {
    const p = s.createProject(me, "p");
    const ids = ["x", "y", "z"].map((t) => s.createTask(me, { projectId: p, title: t }));
    expect(migrateDownOne(db)).toBe("018_fix_commit");
    expect(migrateDownOne(db)).toBe("017_verification_runs");
    expect(migrateDownOne(db)).toBe("016_ops_issue");
    expect(migrateDownOne(db)).toBe("015_setting_changes");
    expect(migrateDownOne(db)).toBe("014_project_category");
    expect(migrateDownOne(db)).toBe("013_project_tags");
    expect(migrateUp(db)).toEqual([
      "013_project_tags",
      "014_project_category",
      "015_setting_changes",
      "016_ops_issue",
      "017_verification_runs",
      "018_fix_commit",
    ]);
    expect(ids.map(seq)).toEqual([1, 2, 3]);
  });
});

describe("표지 API", () => {
  it("짧은 이름과 색을 바꾸고 읽음, 할 일에는 번호", async () => {
    const app = buildApp({ db });
    const h = { authorization: `Bearer ${createKey(db, "author")}` };
    const p = s.createProject(me, "회귀탑 리메이크");
    const t = s.createTask(me, { projectId: p, title: "일" });
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: "PATCH", url: `/v1/projects/${p}`, headers: h, payload });
    const ok = await patch({ shortName: "회귀", color: "purple" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      name: "회귀탑 리메이크",
      shortName: "회귀",
      color: "purple",
    });
    expect((await patch({ shortName: "회 귀" })).statusCode).toBe(400);
    expect((await patch({ shortName: "일곱글자넘는이름" })).statusCode).toBe(400);
    expect((await patch({ color: "brown" })).statusCode).toBe(400);
    const cat = await patch({ category: "game" });
    expect(cat.json().category).toBe("game");
    expect((await patch({ category: "cooking" })).statusCode).toBe(400);
    const back = await patch({ shortName: null, color: null, category: null });
    expect(back.json()).toMatchObject({ shortName: null, color: null, category: null });
    const task = await app.inject({ method: "GET", url: `/v1/tasks/${t}`, headers: h });
    expect(task.json().number).toBe(1);
  });
});
