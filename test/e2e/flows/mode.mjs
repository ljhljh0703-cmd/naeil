import { fixture as data } from "../fixture.mjs";

export const fixture = data;

export async function run({ page, ok, until, api, base, cli, out }) {
  const pc = await page();
  const phone = await page({ width: 390, height: 844 });
  try {
    await Promise.all([pc.p.goto(base), phone.p.goto(base)]);
    await phone.p.getByRole("button", { name: "전체 보기" }).click();
    ok(await phone.p.getByText("방금 한 일").isVisible(), "폰 전체 보기에 방금 한 일이 보임");
    const recent = phone.p.locator("section[aria-labelledby='last-title']");
    ok((await recent.textContent()).includes(" / e2e"), "방금 한 일의 시각과 작성자 사이에 슬래시");
    await phone.p.screenshot({ path: `${out}/mode-today-390-board.png`, fullPage: true });
    await phone.p.getByRole("button", { name: "집중 보기" }).click();
    ok((await recent.count()) === 0, "폰 집중 보기에서 방금 한 일을 접음");
    await phone.p.screenshot({ path: `${out}/mode-today-390-focus.png`, fullPage: true });

    const aiKey = cli("key.js", ["new", "claude", "--kind", "ai"]).stdout.match(
      /nk_[A-Za-z0-9_-]+/,
    )?.[0];
    if (!aiKey) throw new Error("임시 자료에 AI 키를 넣지 못함");
    const ai = { authorization: `Bearer ${aiKey}` };
    const setting = "/v1/settings/claude-mode";
    const task = (await api("GET", "/v1/today")).json.now;
    ok(
      (await api("PUT", setting, { enabled: false }, ai)).status === 422,
      "AI가 이유 없이 끄면 거절",
    );
    const reason = "다음 회의에서 함께 살펴봐요";
    ok(
      (await api("PUT", setting, { enabled: false, reason }, ai)).status === 200,
      "AI가 이유를 남기고 끔",
    );
    await pc.p.reload();
    await phone.p.reload();
    for (const browserPage of [pc.p, phone.p]) {
      const notice = browserPage.locator("main .notice").first();
      await notice.waitFor();
      ok(
        (await notice.textContent()).includes(reason),
        "다시 열어도 오늘 화면 상단에 AI가 끈 이유",
      );
    }
    await pc.p.screenshot({ path: `${out}/mode-ai-off-pc.png` });
    await phone.p.screenshot({ path: `${out}/mode-ai-off-390.png` });
    ok(
      (await api("GET", "/v1/mode", undefined, ai)).status === 422,
      "꺼져 있는 동안 모드 조회 거절",
    );
    ok(
      (await api("PATCH", `/v1/tasks/${task.id}`, { progressNote: "꺼진 동안 남긴 기록" }, ai))
        .status === 200,
      "모드를 꺼도 일반 API가 작업 기록을 받음",
    );
    await pc.p.locator("main .notice").getByRole("button", { name: "다시 켜기" }).click();
    ok(
      await until(async () => (await pc.p.locator("main .notice").count()) === 0),
      "다시 켜면 고정 표시가 사라짐",
    );
    ok((await api("GET", "/v1/mode", undefined, ai)).status === 200, "모드 조회 재개");
    ok(
      (await api("GET", `/v1/tasks/${task.id}`)).json.progressNote === "꺼진 동안 남긴 기록",
      "모드를 끈 동안 받은 진행 메모가 남음",
    );
  } finally {
    await Promise.all([pc.ctx.close(), phone.ctx.close()]);
  }
}
