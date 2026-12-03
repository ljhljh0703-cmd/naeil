import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createKey } from "../src/auth.js";
import { openDb } from "../src/db/connection.js";
import { Store } from "../src/db/store.js";
import { expectSpec } from "./spec-check.js";

const modePath = "/v1/mode";
const settingPath = "/v1/settings/claude-mode";
const settingSpec = "/v1/settings/{name}";
const taskSpec = "/v1/tasks/{taskId}";
const blockSpec = "/v1/tasks/{taskId}/block";
const claude = { actor: "claude", kind: "ai" } as const;
let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
let store: Store;
let human: Record<string, string>;
let ai: Record<string, string>;
let mode: Record<string, string>;
let taskId: string;
let projectId: string;

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db });
  store = new Store(db);
  human = { authorization: `Bearer ${createKey(db, "author")}` };
  ai = { authorization: `Bearer ${createKey(db, "claude")}` };
  mode = { ...ai, "x-naeil-mode": "1" };
  projectId = store.createProject("author", "시험 프로젝트");
  taskId = store.createTask("author", { projectId, title: "오늘 할 일" });
});

afterEach(async () => {
  await app.close();
  db.close();
});

describe("클로드 코드 모드", () => {
  it("모드를 껐을 때 명령은 닫고 일반 작업 기록은 받은 뒤 다시 읽음", async () => {
    const read = (headers = mode) => app.inject({ method: "GET", url: modePath, headers });
    const setting = (enabled: boolean, headers: Record<string, string>, reason?: string) =>
      app.inject({ method: "PUT", url: settingPath, headers, payload: { enabled, reason } });
    const report = (headers: Record<string, string>) =>
      app.inject({
        method: "PATCH",
        url: `/v1/tasks/${taskId}`,
        headers,
        payload: { progressNote: "끈 사이에 한 일" },
      });

    const start = await read();
    expectSpec(start, "GET", modePath);
    expect(start.json()).toMatchObject({ now: { id: taskId }, heldSessions: [], authorWaiting: 0 });
    const forbidden = await read(human);
    expectSpec(forbidden, "GET", modePath);
    expect(forbidden.statusCode).toBe(403);

    const noReason = await setting(false, ai);
    expectSpec(noReason, "PUT", settingSpec);
    expect(noReason.statusCode).toBe(422);
    expect((await setting(false, ai, "첫 줄\n두 번째 줄")).statusCode).toBe(400);
    const off = await setting(false, ai, "기능 확인");
    expectSpec(off, "PUT", settingSpec);
    expect(off.json()).toMatchObject({ enabled: false, changedBy: "claude", changedKind: "ai" });
    const suppressed = await read();
    expectSpec(suppressed, "GET", modePath);
    expect(suppressed.json().type).toContain("switch-off");
    const refused = await report(mode);
    expectSpec(refused, "PATCH", taskSpec);
    expect(refused.statusCode).toBe(422);
    expect(store.getTask(taskId)?.progress_note).toBeNull();
    expect((await report(ai)).statusCode).toBe(200);

    const history = await app.inject({
      method: "GET",
      url: "/v1/changes?entity=setting&entityId=claude-mode",
      headers: human,
    });
    expectSpec(history, "GET", "/v1/changes");
    expect(history.json().items).toEqual([
      expect.objectContaining({
        actor: "claude",
        details: expect.objectContaining({ reason: "기능 확인" }),
      }),
    ]);
    expect((await setting(true, human)).statusCode).toBe(200);
    const handoff = await app.inject({
      method: "GET",
      url: `/v1/handoff?taskId=${taskId}`,
      headers: mode,
    });
    expect(handoff.json().text).toContain("끈 사이에 한 일");
  });

  it("설정 명세와 서버가 키 종류에 따른 이유 입력 규칙을 지킨다", async () => {
    const set = async (payload: { enabled: boolean; reason?: string }, headers = ai) => {
      const result = await app.inject({
        method: "PUT",
        url: "/v1/settings/claude-mode",
        headers,
        payload,
      });
      expectSpec(result, "PUT", settingSpec);
      return result;
    };

    for (const payload of [{ enabled: false }, { enabled: true, reason: "   " }]) {
      const result = await set(payload);
      expect(result.statusCode).toBe(422);
      expect(result.json().type).toMatch(/#reason-required$/);
    }

    const off = await set({ enabled: false, reason: "작업 기록 확인" });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toMatchObject({ enabled: false, reason: "작업 기록 확인" });
    const multiline = await set({ enabled: true, reason: "첫째\n둘째" });
    expect(multiline.statusCode).toBe(400);
    const on = await set({ enabled: true }, human);
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, reason: null });
  });

  it("작가가 끈 스위치는 작가만 다시 켜고 AI가 끈 스위치는 AI도 다시 켬", async () => {
    const set = (name: string, enabled: boolean, headers: Record<string, string>) =>
      app.inject({
        method: "PUT",
        url: `/v1/settings/${name}`,
        headers,
        payload: { enabled, reason: "스위치 권한 확인" },
      });

    for (const name of ["claude-mode", "handoff"] as const) {
      const off = await set(name, false, human);
      expectSpec(off, "PUT", settingSpec);
      expect(off.json()).toMatchObject({ enabled: false, changedKind: "human" });

      for (const enabled of [true, false]) {
        const refused = await set(name, enabled, ai);
        expectSpec(refused, "PUT", settingSpec);
        expect(refused.statusCode).toBe(403);
        expect(refused.json().detail).toBe("작가가 끈 기능은 작가만 다시 켤 수 있어요");
      }
      expect(store.listSettings().find((s) => s.name === name)).toEqual(off.json());
      expect(store.listChanges({ entity: "setting", entityId: name, limit: 10 })).toHaveLength(1);

      expect((await set(name, true, human)).json()).toMatchObject({ enabled: true });
      expect((await set(name, false, ai)).json()).toMatchObject({
        enabled: false,
        changedKind: "ai",
      });
      expect((await set(name, true, ai)).json()).toMatchObject({
        enabled: true,
        changedKind: "ai",
      });
    }
  });

  it("기술 문제와 진행 메모를 같이 저장하며 외부 작업의 작가 확인 경계를 지킴", async () => {
    const block = (id: string | undefined, note: string) =>
      app.inject({
        method: "PUT",
        url: `/v1/tasks/${id}/block`,
        headers: mode,
        payload: { reason: "tech", note },
      });
    const blocked = await block(taskId, "테스트 창이 열리지 않아요");
    expectSpec(blocked, "PUT", blockSpec);
    expect(blocked.json()).toMatchObject({
      blockedReason: "tech",
      progressNote: "테스트 창이 열리지 않아요",
    });
    const external = store.createTask("author", {
      projectId,
      title: "외부 작업",
      source: "github",
    });
    const done = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${external}`,
      headers: mode,
      payload: { status: "done" },
    });
    expect(done.json()).toMatchObject({ blockedReason: "my_decision" });
    expect((await block(external, "덮어쓰기 금지")).statusCode).toBe(422);
    expect(store.getTask(external)?.progress_note).toBeNull();
  });

  it("변경 기록이 저장되지 않으면 설정도 바뀌지 않음", () => {
    db.exec(`
      CREATE TRIGGER prevent_setting_history BEFORE INSERT ON change_log
      WHEN NEW.entity = 'setting' BEGIN SELECT RAISE(ABORT, '기록 저장 실패'); END;
    `);
    expect(() => store.setSetting(claude, "claude-mode", false, "기능 확인")).toThrow(
      "기록 저장 실패",
    );
    expect(store.isOn("claude-mode")).toBe(true);
    expect(store.listChanges({ entity: "setting" })).toEqual([]);
  });
});
