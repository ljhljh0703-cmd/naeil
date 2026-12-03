export async function run({ api, base, ok, out, page, until }) {
  const pc = await page();
  const phone = await page({ width: 390, height: 844 });
  const screens = [
    [pc, "pc"],
    [phone, "390"],
  ];
  const firstTitle = "처음 넣은 일";
  const externalTitle = "배포 안내 원문";
  const heldTitle = "다른 세션이 잡은 일";
  const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  try {
    for (const [{ p }, view] of screens) {
      await p.goto(base);
      await p.getByRole("heading", { name: "지금 할 것이 없습니다" }).waitFor();
      const hint = p.getByText("프로젝트 이름을 비워 두면 「기본」 프로젝트에 넣습니다.");
      await hint.waitFor();
      const title = p.getByRole("textbox", { name: "할 일", exact: true });
      const box = await title.boundingBox();
      ok(
        box && box.y + box.height <= p.viewportSize().height,
        `${view} 빈 오늘에서 할 일 입력이 첫 화면에 있음`,
      );
      ok(await noOverflow(p), `${view} 빈 오늘 가로 넘침 없음`);
      await p.screenshot({ path: `${out}/first-use-empty-${view}.png` });
    }

    await phone.p.getByRole("button", { name: "집중 보기" }).click();
    await phone.p.getByRole("heading", { name: "오늘 할 일을 다 끝냈습니다" }).waitFor();
    ok(
      await phone.p.getByRole("textbox", { name: "할 일", exact: true }).isVisible(),
      "빈 집중 보기에서도 바로 할 일을 넣을 수 있음",
    );
    await phone.p.getByRole("button", { name: "전체 보기" }).click();

    await pc.p.getByRole("textbox", { name: "할 일", exact: true }).fill(firstTitle);
    await pc.p.getByRole("button", { name: "넣기", exact: true }).click();
    const now = (p) => p.getByRole("region", { name: "지금 할 것" });
    await now(pc.p).getByRole("link", { name: firstTitle }).waitFor();
    const project = (await api("GET", "/v1/projects")).json.items[0];
    const first = (await api("GET", "/v1/tasks")).json.items[0];
    ok(
      project?.name === "기본" && first.projectId === project.id,
      "기본 프로젝트와 첫 할 일이 함께 조회됨",
    );
    await api("PATCH", `/v1/tasks/${first.id}`, { status: "done" });
    const external = await api("POST", "/v1/tasks", {
      projectId: project.id,
      title: externalTitle,
      body: "운영 이슈에서 전달한 안내입니다.",
      externalText: true,
    });
    ok(
      external.status === 201 && external.json.externalText === true,
      "명세대로 외부 입력 할 일을 만듦",
    );

    const held = await api("POST", "/v1/tasks", { projectId: project.id, title: heldTitle });
    const hold = await api("POST", `/v1/tasks/${held.json.id}/hold`, undefined, {
      "content-type": "application/json",
      "x-naeil-session": "session-3",
    });
    ok(
      hold.status === 200 && hold.json.heldBy.includes("session-3"),
      "실제 HTTP에서 빈 JSON 요청으로 잡음",
    );

    for (const [{ p }, view] of screens) {
      await p.reload();
      await now(p).getByRole("link", { name: externalTitle }).waitFor();
      ok(
        (await now(p).getByText("[자료]", { exact: true }).isVisible()) &&
          (await now(p).getByRole("button", { name: "시작", exact: true }).count()) === 0,
        `${view} 지금 할 것에 자료 표시가 있고 시작을 권하지 않음`,
      );
      await now(p).getByRole("button", { name: "자료 보기" }).click();
      await p.locator(".detail").getByRole("heading", { name: externalTitle }).waitFor();
      ok(
        (await api("GET", `/v1/tasks/${external.json.id}`)).json.status === "todo",
        `${view} 자료 보기로 상세를 열어도 상태를 바꾸지 않음`,
      );
      await p.goto(base);
      await now(p).getByRole("link", { name: externalTitle }).waitFor();
      const recent = p.getByRole("region", { name: "방금 한 일" });
      const recentMaterial = recent.getByRole("listitem").filter({ hasText: externalTitle });
      ok(
        await recentMaterial.getByText("[자료]", { exact: true }).isVisible(),
        `${view} 최근 변경 기록에도 자료 표시`,
      );
      await p.getByRole("button", { name: /할 일 전체 .* 펼치기/ }).click();
      const list = p.locator(".all-list");
      const material = list.getByRole("listitem").filter({ hasText: externalTitle });
      const working = list.getByRole("listitem").filter({ hasText: heldTitle });
      ok(
        await material.getByText("[자료]", { exact: true }).isVisible(),
        `${view} 오늘 목록에 자료 표시`,
      );
      ok(
        (await working.getByText("AI 작업 중", { exact: true }).isVisible()) &&
          (await working.getByText("e2e / session-3", { exact: true }).isVisible()),
        `${view} 오늘 목록에 잡은 사람과 세션 표시`,
      );
      ok(await noOverflow(p), `${view} 표시를 펼친 오늘 목록에 가로 넘침 없음`);
      await p.screenshot({ fullPage: true, path: `${out}/first-use-material-${view}.png` });

      await p.getByRole("button", { name: "API 키 바꾸기" }).click();
      await p.getByRole("heading", { name: "API 키 넣기" }).waitFor();
      ok(
        await until(async () =>
          (await p.getByText(/^터미널에서/).textContent()).includes("화면용 API 키"),
        ),
        `${view} 운영체제와 관계없는 API 키 안내`,
      );
      await p.screenshot({ path: `${out}/first-use-key-${view}.png` });
    }
  } finally {
    await Promise.all(screens.map(([screen]) => screen.ctx.close()));
  }
}
