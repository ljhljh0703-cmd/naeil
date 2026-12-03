import { expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createKey } from "../src/auth.js";
import { openDb } from "../src/db/connection.js";
import { Store } from "../src/db/store.js";
import type { VerificationInput } from "../src/verification.js";
import { expectSpec } from "./spec-check.js";

it("자동 검사만 실행 결과를 기록하고 재전송, 기록 실패, 이슈 변경에도 원본을 보존함", async () => {
  const db = openDb(":memory:");
  const app = buildApp({ db, clock: () => new Date("2026-12-04T03:00:00Z") });
  try {
    const store = new Store(db);
    const actor = { kind: "human", actor: "author" } as const;
    const human = { authorization: `Bearer ${createKey(db, "author")}` };
    const ai = { authorization: `Bearer ${createKey(db, "claude")}` };
    const ci = { authorization: `Bearer ${createKey(db, "ci-check", "me", "ci")}` };
    const projectId = store.createProject(actor, "운영 연동 시험");
    const id = store.createTask(actor, { projectId, title: "검사할 일" });
    const r: VerificationInput = {
      issueUrl: "https://ops.example.test/incidents/27",
      executionId: "demo/042/1",
      commit: "a".repeat(40),
      result: "pass",
      finishedAt: "2026-12-04T02:00:00Z",
      evidenceUrl: "https://builds.example.test/runs/42",
    };
    store.setOpsIssue(actor, id, r.issueUrl);
    const url = `/v1/tasks/${id}/verification`;
    const spec = "/v1/tasks/{taskId}/verification";
    const post = async (payload: object, headers = ci) => {
      const res = await app.inject({ method: "POST", url, headers, payload });
      if (res.statusCode !== 500) expectSpec(res, "POST", spec);
      return res;
    };
    const list = async () => {
      const response = await app.inject({ method: "GET", url, headers: human });
      expectSpec(response, "GET", spec);
      expect(response.statusCode).toBe(200);
      return response.json().items;
    };
    expect((await post(r, human)).statusCode).toBe(403);
    expect((await post(r, ai)).statusCode).toBe(403);
    expect((await post({ ...r, commit: "짧은 번호" })).statusCode).toBe(400);
    expect((await post({ ...r, recordedBy: "다른 키" })).statusCode).toBe(400);
    expect(await list()).toEqual([]);

    const accepted = await post(r);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      ...r,
      finishedAt: "2026-12-04T02:00:00.000Z",
      recordedBy: "ci-check",
      recordedAt: "2026-12-04T03:00:00.000Z",
    });
    expect((await post(r)).json()).toEqual(accepted.json());
    const conflict = await post({ ...r, result: "fail" });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().type).toMatch(/#verification-conflict$/);
    expect(await list()).toEqual([accepted.json()]);
    expect(
      store.listChanges({ entityId: id }).filter((c) => c.action === "verification-recorded"),
    ).toHaveLength(1);

    const older = { ...r, executionId: "demo/041/1", finishedAt: "2026-12-04T01:00:00Z" };
    db.exec(`CREATE TRIGGER fail_verification_history BEFORE INSERT ON change_log
      WHEN NEW.action = 'verification-recorded' BEGIN SELECT RAISE(ABORT, '시험용 기록 실패'); END`);
    expect((await post(older)).statusCode).toBe(500);
    expect(await list()).toEqual([accepted.json()]);
    db.exec("DROP TRIGGER fail_verification_history");
    expect((await post(older)).statusCode).toBe(200);
    expect((await list()).map((x: VerificationInput) => x.executionId)).toEqual([
      r.executionId,
      older.executionId,
    ]);

    store.setOpsIssue(actor, id, "https://ops.example.test/incidents/28");
    expect((await post(r)).statusCode).toBe(422);
    expect(await list()).toEqual([]);
  } finally {
    await app.close();
    db.close();
  }
});
