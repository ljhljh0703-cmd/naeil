import { fixture as data } from "../fixture.mjs";

export const fixture = data;

export async function run({ api, base, cli, ok, out, page, until }) {
  const item = (await api("GET", "/v1/tasks?limit=200")).json.items.find(
    (t) => t.title === "이름 바꾸기",
  );
  const task = `/v1/tasks/${item.id}`;
  const issueUrl = "https://ops.example.test/incidents/27";
  const key = (name, kind) => {
    const value = cli("key.js", ["new", name, "--kind", kind]).stdout.match(
      /nk_[A-Za-z0-9_-]+/,
    )?.[0];
    if (!value) throw new Error("시험 자료에 API 키를 넣지 못함");
    return { authorization: `Bearer ${value}` };
  };
  const ci = key("ci-check", "ci");
  const ai = key("claude", "ai");
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  const address = new URL(base);
  address.searchParams.set("open", `task:${item.id}`);
  const pane = (p) => p.getByRole("region", { name: "검증 기록" });
  const field = (p, label) =>
    pane(p).getByText(label, { exact: true }).locator("xpath=..").locator("dd");
  const waitFor = (p, label, value) =>
    until(async () => (await field(p, label).textContent())?.includes(value));
  const submitCommit = async (p, commit) => {
    await pane(p).getByLabel("수정 커밋").fill(commit);
    await pane(p).getByRole("button", { name: "저장" }).click();
  };
  const receipt = (commit, result, executionId) =>
    api(
      "POST",
      `${task}/verification`,
      {
        issueUrl,
        commit,
        result,
        executionId,
        finishedAt: "2026-12-04T02:00:00Z",
        evidenceUrl: `https://builds.example.test/${executionId}`,
      },
      ci,
    );

  const pc = await page();
  const phone = await page({ width: 390, height: 844 });
  try {
    ok(
      (await api("PUT", `${task}/ops-issue`, { url: issueUrl })).status === 200,
      "시험 운영 이슈 연결",
    );
    await pc.p.goto(address.href);
    ok(await waitFor(pc.p, "검증됨", "모름"), "검사 기록이 없으면 모름");
    await submitCommit(pc.p, a);
    ok(await waitFor(pc.p, "수정됨", a.slice(0, 12)), "수정 커밋을 화면에서 저장");
    ok((await receipt(a, "pass", "build-pass")).status === 200, "자동 검사 통과 기록 저장");
    await pc.p.reload();
    ok(await waitFor(pc.p, "검증됨", "통과"), "같은 커밋의 자동 검사 결과가 새로고침 뒤 통과");
    await pane(pc.p).scrollIntoViewIfNeeded();
    await pc.p.screenshot({ path: `${out}/verification-pass-pc.png` });

    await phone.p.goto(address.href);
    await submitCommit(phone.p, b);
    ok(await waitFor(phone.p, "검증됨", "낡음"), "수정 커밋을 바꾸면 이전 결과가 낡음");
    ok(
      await phone.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "390px에서 가로 넘침 없음",
    );
    await pane(phone.p).scrollIntoViewIfNeeded();
    await phone.p.screenshot({ path: `${out}/verification-stale-390.png` });

    await pc.p.goto(base);
    await pc.p.getByRole("button", { name: "검증 규칙 켜짐", exact: true }).click();
    const off = pc.p.getByRole("button", { name: "검증 규칙 꺼짐", exact: true });
    await off.waitFor();
    const recent = pc.p.getByRole("region", { name: "방금 한 일" });
    await recent.waitFor();
    ok(
      (await recent.getByText("검증 규칙 수정", { exact: true }).count()) === 0,
      "검증 규칙 변경은 방금 한 일에 섞이지 않음",
    );
    await off.scrollIntoViewIfNeeded();
    await pc.p.screenshot({ path: `${out}/verification-switch-off-pc.png` });
    await phone.p.reload();
    await phone.p.locator("#detail-title:not([aria-busy])").waitFor();
    ok(
      (await pane(phone.p).count()) === 0 &&
        (await api("GET", `${task}/verification-status`)).status === 422,
      "끄면 화면 상태와 판정이 숨음",
    );
    await phone.p.screenshot({ path: `${out}/verification-off-390.png` });
    ok((await receipt(b, "fail", "build-off")).status === 200, "꺼진 동안 검사 실행 결과를 받음");
    const waiting = await api("PATCH", task, { status: "done" }, ai);
    ok(
      waiting.json.blockedReason === "my_decision",
      "꺼진 동안 받은 AI 완료 보고도 작가 확인 대기",
    );
    await off.click();
    await pc.p.getByRole("button", { name: "검증 규칙 켜짐", exact: true }).waitFor();
    await pc.p.goto(address.href);
    ok(await waitFor(pc.p, "검증됨", "실패"), "다시 켜면 꺼진 동안 받은 검사 결과 표시");
    ok(
      await waitFor(pc.p, "사람 확인", "기다림"),
      "자동 검사 결과를 받아도 작가 확인은 계속 기다림",
    );
    await pane(pc.p).scrollIntoViewIfNeeded();
    await pc.p.screenshot({ path: `${out}/verification-fail-pc.png` });
    await pc.p.locator(".detail").getByRole("button", { name: "완료", exact: true }).click();
    ok(await waitFor(pc.p, "사람 확인", "확인함"), "작가가 답한 뒤 확인함 표시");
  } finally {
    await Promise.all([pc.ctx.close(), phone.ctx.close()]);
  }
}
