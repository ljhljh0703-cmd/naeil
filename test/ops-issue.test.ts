import { expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createKey } from "../src/auth.js";
import { openDb } from "../src/db/connection.js";
import { Store } from "../src/db/store.js";
import { expectSpec } from "./spec-check.js";

it("운영 이슈를 연결하고 끊는 권한과 확인 대기를 지키며 실패한 변경은 저장하지 않음", async () => {
  const db = openDb(":memory:");
  const app = buildApp({ db });
  try {
    const store = new Store(db);
    const human = { authorization: `Bearer ${createKey(db, "author")}` };
    const ai = { authorization: `Bearer ${createKey(db, "claude")}` };
    const projectId = store.createProject("author", "시험 프로젝트");
    const id = store.createTask("author", { projectId, title: "전투 화면 확인" });
    const path = `/v1/tasks/${id}`;
    const spec = "/v1/tasks/{taskId}/ops-issue";
    const write = async (url: string | null, headers = human) => {
      const r = await app.inject({
        method: "PUT",
        url: `${path}/ops-issue`,
        headers,
        payload: { url },
      });
      expectSpec(r, "PUT", spec);
      return r;
    };
    const source = "https://ops.example.test/incidents/27";
    const linked = await write(source);
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({ opsIssueUrl: source, source: "direct" });
    const history = store.listChanges({ entityId: id });
    expect((await write(source)).statusCode).toBe(200);
    expect((await write("ftp://ops.example.test/incidents/27")).statusCode).toBe(400);
    expect((await write(null, ai)).statusCode).toBe(403);
    expect(store.listChanges({ entityId: id })).toEqual(history);
    expect(
      (await app.inject({ method: "GET", url: path, headers: human })).json().opsIssueUrl,
    ).toBe(source);

    const reported = await app.inject({
      method: "PATCH",
      url: path,
      headers: ai,
      payload: { status: "done" },
    });
    expectSpec(reported, "PATCH", "/v1/tasks/{taskId}");
    expect(reported.statusCode).toBe(200);
    expect(reported.json()).toMatchObject({ status: "todo", blockedReason: "my_decision" });
    expect(store.getDecision(id)?.kind).toBe("done_check");

    db.exec(`CREATE TRIGGER fail_issue_history BEFORE INSERT ON change_log
      BEGIN SELECT RAISE(ABORT, '시험용 기록 실패'); END`);
    const failed = await app.inject({
      method: "PUT",
      url: `${path}/ops-issue`,
      headers: human,
      payload: { url: null },
    });
    expect(failed.statusCode).toBe(500);
    expect(store.getTask(id)?.ops_issue_url).toBe(source);
    db.exec("DROP TRIGGER fail_issue_history");
    expect((await write(null)).json()).toMatchObject({
      opsIssueUrl: null,
      blockedReason: "my_decision",
    });
    expect(store.getDecision(id)?.answered_at).toBeNull();
  } finally {
    await app.close();
    db.close();
  }
});
