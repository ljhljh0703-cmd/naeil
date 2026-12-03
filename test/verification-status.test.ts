import { expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createKey } from "../src/auth.js";
import { openDb } from "../src/db/connection.js";
import { Store } from "../src/db/store.js";
import { expectSpec } from "./spec-check.js";

it("현재 수정의 검사를 판정하고 스위치를 꺼도 새 기록과 작가 확인 대기를 보존함", async () => {
  const db = openDb(":memory:");
  const app = buildApp({ db });
  try {
    const store = new Store(db);
    const actor = { kind: "human", actor: "author" } as const;
    const human = { authorization: `Bearer ${createKey(db, "author")}` };
    const ai = { authorization: `Bearer ${createKey(db, "claude")}` };
    const ci = { authorization: `Bearer ${createKey(db, "ci-check", "me", "ci")}` };
    const projectId = store.createProject(actor, "검증 상태 확인");
    const id = store.createTask(actor, { projectId, title: "연결한 할 일" });
    const task = `/v1/tasks/${id}`;
    const issueUrl = "https://ops.example.test/incidents/27";
    store.setOpsIssue(actor, id, issueUrl);
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const c = "c".repeat(40);
    const call = (
      method: "GET" | "PUT" | "POST" | "PATCH",
      url: string,
      payload?: object,
      headers = human,
    ) => app.inject({ method, url, headers, payload });
    const status = async () => {
      const response = await call("GET", `${task}/verification-status`);
      expectSpec(response, "GET", "/v1/tasks/{taskId}/verification-status");
      return response;
    };
    const commit = (value: string, headers = human) =>
      call("PUT", `${task}/fix-commit`, { commit: value }, headers);
    const report = (value: string, result: "pass" | "fail", at: string, executionId: string) =>
      call(
        "POST",
        `${task}/verification`,
        {
          issueUrl,
          executionId,
          commit: value,
          result,
          finishedAt: at,
          evidenceUrl: `https://builds.example.test/${executionId}`,
        },
        ci,
      );
    expect((await status()).json()).toEqual({
      fixedCommit: null,
      verdict: "unknown",
      author: "waiting",
      run: null,
    });
    const forbidden = await commit(a, ci);
    expectSpec(forbidden, "PUT", "/v1/tasks/{taskId}/fix-commit");
    expect(forbidden.statusCode).toBe(403);
    const fixed = await commit(a, ai);
    expectSpec(fixed, "PUT", "/v1/tasks/{taskId}/fix-commit");
    expect(fixed.json().fixedCommit).toBe(a);
    const repeated = await commit(a.toUpperCase());
    expectSpec(repeated, "PUT", "/v1/tasks/{taskId}/fix-commit");
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().fixedCommit).toBe(a);
    expect(repeated.headers.etag).toBe(fixed.headers.etag);
    expect(
      store.listChanges({ entityId: id }).filter((row) => row.action === "fix-commit"),
    ).toHaveLength(1);
    expect((await status()).json().verdict).toBe("unknown");
    expect((await report(a, "pass", "2026-12-04T02:00:00Z", "new-pass")).statusCode).toBe(200);
    expect((await report(a, "fail", "2026-12-04T01:00:00Z", "late-fail")).statusCode).toBe(200);
    expect((await status()).json()).toMatchObject({
      verdict: "pass",
      author: "waiting",
      run: { executionId: "new-pass" },
    });

    expect((await commit(b)).statusCode).toBe(200);
    expect((await status()).json()).toMatchObject({ fixedCommit: b, verdict: "stale" });
    const off = await call(
      "PUT",
      "/v1/settings/verification",
      { enabled: false, reason: "잠시 확인을 미룸" },
      ai,
    );
    expect(off.statusCode).toBe(200);
    const hidden = await status();
    expect(hidden.statusCode).toBe(422);
    expect(hidden.json().type).toMatch(/#switch-off$/);
    expect((await report(b, "fail", "2026-12-04T03:00:00Z", "while-off")).statusCode).toBe(200);
    expect((await call("PATCH", task, { status: "done" }, ai)).json().blockedReason).toBe(
      "my_decision",
    );
    expect(store.getDecision(id)?.answered_at).toBeNull();
    expect((await call("PUT", "/v1/settings/verification", { enabled: true })).statusCode).toBe(
      200,
    );
    expect((await status()).json()).toMatchObject({
      verdict: "fail",
      author: "waiting",
      run: { executionId: "while-off" },
    });
    expect(store.getTask(id)?.blocked_reason).toBe("my_decision");
    expect((await call("POST", `${task}/decision/answer`, { answer: "완료" })).statusCode).toBe(
      200,
    );
    expect((await status()).json()).toMatchObject({ verdict: "fail", author: "confirmed" });
    expect((await commit(c)).statusCode).toBe(200);
    expect((await status()).json()).toMatchObject({
      fixedCommit: c,
      verdict: "stale",
      author: "confirmed",
    });
  } finally {
    await app.close();
    db.close();
  }
});
