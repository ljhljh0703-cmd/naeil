import { fixture as data } from "../fixture.mjs";

export const fixture = data;

export async function run({ api, base, ok, out, page, until }) {
  const task = (await api("GET", "/v1/tasks?limit=200")).json.items.find(
    (t) => t.title === "이름 바꾸기",
  );
  const address = "https://ops.example.test/incidents/27";
  const url = new URL(base);
  url.searchParams.set("open", `task:${task.id}`);
  const pc = await page();
  const phone = await page({ width: 390, height: 844 });
  try {
    await pc.ctx.route(address, (req) =>
      req.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>운영 이슈 27</h1>" }),
    );
    await pc.p.goto(url.href);
    const issue = (p) => p.getByRole("region", { name: "운영 이슈" });
    const input = (p) => issue(p).getByLabel("원문 주소");
    const open = (p) => issue(p).getByRole("link", { name: "원문 열기" });
    const save = async (p, text) => {
      await input(p).fill(text);
      await issue(p).getByRole("button", { name: "저장" }).click();
    };
    const summary = (p) => issue(p).locator("summary");
    await summary(pc.p).waitFor();
    ok(!(await input(pc.p).isVisible()), "연결이 없는 운영 이슈 입력은 기본으로 접힘");
    await summary(pc.p).click();
    await save(pc.p, address);
    await open(pc.p).waitFor();
    ok(
      (await open(pc.p).getAttribute("href")) === address,
      "저장한 원문 주소가 열기 링크에 연결됨",
    );
    await pc.p.reload();
    await open(pc.p).waitFor();
    await issue(pc.p).scrollIntoViewIfNeeded();
    ok((await input(pc.p).inputValue()) === address, "PC 새로고침 뒤 원문 주소가 남음");
    await pc.p.screenshot({ path: `${out}/ops-issue-pc.png` });
    const [popup] = await Promise.all([pc.ctx.waitForEvent("page"), open(pc.p).click()]);
    await popup.getByRole("heading", { name: "운영 이슈 27" }).waitFor();
    ok(popup.url() === address, "원문 열기로 별도 탭의 시험 원문을 읽음");
    await popup.close();

    await save(pc.p, "ftp://ops.example.test/incidents/27");
    const error = pc.p.getByText("http 또는 https로 시작하는 원문 주소를 입력해 주세요");
    await error.waitFor();
    await error.scrollIntoViewIfNeeded();
    ok(
      (await open(pc.p).getAttribute("href")) === address,
      "잘못된 주소를 안내하고 저장한 링크는 유지",
    );
    await pc.p.screenshot({ path: `${out}/ops-issue-error-pc.png` });

    await phone.p.goto(url.href);
    await open(phone.p).waitFor();
    await issue(phone.p).scrollIntoViewIfNeeded();
    ok(
      (await open(phone.p).getAttribute("href")) === address,
      "390px에서 읽은 원문 주소가 저장값과 일치",
    );
    ok(
      await phone.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "390px 가로 넘침 없음",
    );
    await phone.p.screenshot({ path: `${out}/ops-issue-390.png` });
    await save(phone.p, "ftp://ops.example.test/incidents/27");
    const phoneError = phone.p.getByRole("alert");
    await phoneError.waitFor();
    ok(
      (await phoneError.textContent()).includes("원문 주소를 입력해 주세요"),
      "390px에서도 주소 오류 안내",
    );
    await issue(phone.p).getByRole("button", { name: "연결 끊기" }).click();
    ok(await until(async () => (await open(phone.p).count()) === 0), "전화 화면에서 연결 끊기");
    await phone.p.reload();
    await summary(phone.p).waitFor();
    ok(!(await input(phone.p).isVisible()), "연결을 끊고 새로고침하면 원문 주소 입력은 접힘");
    await summary(phone.p).click();
    ok(
      (await input(phone.p).inputValue()) === "" && (await open(phone.p).count()) === 0,
      "새로고침 뒤에도 연결 없음",
    );
  } finally {
    await Promise.all([pc.ctx.close(), phone.ctx.close()]);
  }
}
