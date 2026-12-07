// 정리 규칙 (작가 2026-12-07): AI 와 가져오기가 쓴 일을 정리해서 분류한다
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/connection.js";
import { Store } from "../src/db/store.js";
import { IMPORTER, runImport } from "../src/importer.js";
import { buildToday } from "../src/shape.js";
import { cleanTitle, INBOX, sameWork } from "../src/tidy.js";

let db: Database.Database;
let s: Store;
let now = new Date("2026-12-07T03:00:00Z");
const me = { actor: "author", session: null, kind: "human" as const };
const ai = { actor: "claude", session: "s-9", kind: "ai" as const };
const later = (days: number) => {
  now = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
};

beforeEach(() => {
  now = new Date("2026-12-07T03:00:00Z");
  db = openDb(":memory:");
  s = new Store(db, "me", () => now);
});

describe("제목 정리", () => {
  it("날짜, 걸리는 시간, 세션 번호, 파일 경로, AI 이름을 빼고 뺀 말은 돌려준다", () => {
    expect(cleanTitle("11/30 Coursera 모듈 3 평가 (3~4시간)")).toEqual({
      title: "Coursera 모듈 3 평가",
      removed: ["(3~4시간)", "11/30"],
    });
    expect(cleanTitle("루트 지시서 옮기기 (작가 11-13 「제안대로」 승인)").title).toBe(
      "루트 지시서 옮기기",
    );
    expect(cleanTitle("[Claude] session-3 보고서 정리 wiki/a/b.md").title).toBe("보고서 정리");
    expect(cleanTitle("Codex: 2026-12-01 세션 4 정리 약 2시간").title).toBe("정리");
  });

  it("이름의 일부인 숫자는 그대로 둔다", () => {
    expect(cleanTitle("M1-2 마무리 (M1-2 정리)").title).toBe("M1-2 마무리 (M1-2 정리)");
    expect(cleanTitle("3분기 매출 보기").title).toBe("3분기 매출 보기");
    expect(cleanTitle("12월 3일").title).toBe("12월 3일"); // 다 지워지면 원래대로
  });

  it("띄어쓰기만 다른 일은 같은 일, 숫자가 다른 일은 다른 일", () => {
    expect(sameWork("보고서 정리하기", "보고서 정리 하기")).toBe(true);
    expect(sameWork("모듈 3 평가", "모듈 4 평가")).toBe(false);
  });
});

describe("AI 가 쓰는 할 일", () => {
  it("제목을 정리하고 뺀 말은 상세로 옮긴다. 사람이 쓴 제목은 그대로", () => {
    const p = s.createProject(me, "성좌");
    const a = s.createTask(ai, { projectId: p, title: "11/30 전투 밸런스 보기 (2시간)" });
    expect(s.getTask(a)).toMatchObject({
      title: "전투 밸런스 보기",
      body: "제목에서 뺀 말: (2시간), 11/30",
    });
    const h = s.createTask(me, { projectId: p, title: "11/30 내가 쓴 제목" });
    expect(s.getTask(h)?.title).toBe("11/30 내가 쓴 제목");
  });

  it("같은 프로젝트에 같은 일이 열려 있으면 새로 만들지 않고 합친다", () => {
    const p = s.createProject(me, "성좌");
    const a = s.createTask(ai, { projectId: p, title: "보고서 정리하기" });
    const b = s.createTask(ai, { projectId: p, title: "보고서 정리 하기", body: "둘째 메모" });
    expect(b).toBe(a);
    expect(s.listTasks()).toHaveLength(1);
    expect(s.getTask(a)?.body).toBe("둘째 메모");
    // 사람은 같은 제목도 따로 만들 수 있다
    s.createTask(me, { projectId: p, title: "보고서 정리하기" });
    expect(s.listTasks()).toHaveLength(2);
  });

  it("작가에게 물을 때 선택지 2개와 추천이 없으면 거절. 사람은 그냥 물을 수 있다", () => {
    const p = s.createProject(me, "성좌");
    const t = s.createTask(ai, { projectId: p, title: "고를 것" });
    expect(() => s.askDecision(ai, t, { question: "어쩌지?" })).toThrow(/추천/);
    expect(() =>
      s.askDecision(ai, t, { question: "어쩌지?", options: ["가", "나"], recommended: "다" }),
    ).toThrow(/추천/);
    expect(s.getTask(t)?.blocked_reason).toBeNull();
    s.askDecision(ai, t, { question: "어쩌지?", options: ["가", "나"], recommended: "가" });
    expect(s.getTask(t)?.blocked_reason).toBe("my_decision");
    const u = s.createTask(me, { projectId: p, title: "내 질문" });
    s.askDecision(me, u, { question: "메모" });
    expect(s.getTask(u)?.blocked_reason).toBe("my_decision");
  });

  it("바깥에서 온 작가 몫 일은 AI 가 끝낼 수 없다 (확인 질문도 만들지 않음)", () => {
    const p = s.createProject(me, "성좌");
    const t = s.createTask(me, {
      projectId: p,
      title: "직접 해 보기",
      source: "vault",
      sourceRef: "a",
    });
    expect(() => s.updateTask(ai, t, { status: "done" })).toThrow(/작가가 할 일/);
    expect(s.getTask(t)?.status).toBe("todo");
    expect(s.listDecisions({ open: true })).toHaveLength(0);
  });
});

const fetchIssues = async (url: string) => ({
  ok: true,
  status: 200,
  json: async () =>
    url.includes("state=open")
      ? [{ number: 1, title: "이슈 하나", state: "open", html_url: "https://x/1" }]
      : [],
});
const deps = () => ({ fetch: fetchIssues, now: () => now });
const cfg = { sources: [{ type: "github" as const, repo: "o/new" }] };

describe("분류 대기", () => {
  it("등록 안 된 프로젝트의 일은 분류 대기로, 그 이름이 등록되면 옮겨 간다", async () => {
    await runImport(s, cfg, deps());
    expect(s.listProjects().map((p) => p.name)).toEqual([INBOX]);
    const inbox = s.inboxId() as string;
    expect(s.listTasks().map((t) => t.project_id)).toEqual([inbox]);
    // 분류 대기의 일은 지금 할 것이 되지 않는다 (작가 몫이어도)
    s.createTask(me, { projectId: inbox, title: "작가 몫 미분류" });
    expect(buildToday(s, "2026-12-07", now).now).toBeNull();

    const real = s.createProject(me, "o/new");
    await runImport(s, cfg, deps());
    const moved = s.findBySource("github", "o/new#1");
    expect(moved?.project_id).toBe(real);
    expect(moved?.milestone_id).toBeNull();
  });

  it("분류 대기에서 14일 동안 안 맞으면 휴지통으로 (되살릴 수 있음)", async () => {
    await runImport(s, cfg, deps());
    const t = s.findBySource("github", "o/new#1")?.id as string;
    later(13);
    expect(s.tidySweep(IMPORTER).trashed).toBe(0);
    later(1);
    expect(s.tidySweep(IMPORTER).trashed).toBe(1);
    expect(s.getTask(t)).toBeUndefined();
    expect(s.getTask(t, { includeTrashed: true })?.deleted_at).not.toBeNull();
  });

  it("주기 청소가 예전에 AI 가 쓴 지저분한 제목을 고친다. 사람이 쓴 것은 그대로", () => {
    const p = s.createProject(me, "코세라");
    const a = s.createTask(ai, { projectId: p, title: "평가" });
    db.prepare("UPDATE tasks SET title = ? WHERE id = ?").run("11/30 평가 (3~4시간)", a);
    const h = s.createTask(me, { projectId: p, title: "11/30 내 메모" });
    expect(s.tidySweep(IMPORTER).retitled).toBe(1);
    expect(s.getTask(a)?.title).toBe("평가");
    expect(s.getTask(h)?.title).toBe("11/30 내 메모");
  });
});

describe("묵은 일", () => {
  it("14일 손 안 댄 일은 오늘 화면에서 빠져 나중으로", () => {
    const p = s.createProject(me, "코세라");
    const old = s.createTask(me, { projectId: p, title: "오래된 일" });
    later(10);
    const fresh = s.createTask(me, { projectId: p, title: "새 일" });
    later(4);
    const t = buildToday(s, "2026-12-21", now);
    expect(t.now?.id).toBe(fresh);
    expect(t.laterCount).toBe(1);
    // 손대면 다시 보임
    s.updateTask(me, old, { priority: "high" });
    expect(buildToday(s, "2026-12-21", now).now?.id).toBe(old);
  });
});

describe("합치기 한 묶음", () => {
  it("합친 기록이 저장되지 않으면 메모도 붙지 않는다", () => {
    const p = s.createProject(me, "성좌");
    const a = s.createTask(ai, { projectId: p, title: "보고서 정리" });
    db.exec(`CREATE TRIGGER fail_merge BEFORE INSERT ON change_log
             WHEN NEW.action = 'merge-in'
             BEGIN SELECT RAISE(ABORT, '기록 저장 실패 주입'); END`);
    expect(() => s.createTask(ai, { projectId: p, title: "보고서 정리", body: "메모" })).toThrow();
    expect(s.getTask(a)?.body).toBeNull();
  });
});
