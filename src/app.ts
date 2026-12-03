import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import AjvModule from "ajv";
import formatsModule from "ajv-formats";
import type Database from "better-sqlite3";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type RouteHandlerMethod,
} from "fastify";
import { findKey, type KeyInfo, type KeyKind } from "./auth.js";
import { backupState } from "./backup-files.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import { openDb } from "./db/connection.js";
import {
  type BlockedReason,
  type ChangeFilter,
  type Decision,
  type Milestone,
  type MilestonePatch,
  type Project,
  type ProjectPatch,
  type Status,
  Store,
  type Task,
  type TaskPatch,
} from "./db/store.js";
import {
  AppError,
  BadInput,
  ERROR_DOCS,
  Forbidden,
  NotFound,
  RuleViolation,
  Unauthorized,
  VersionMismatch,
} from "./errors.js";
import { buildHandoff } from "./handoff.js";
import { type DbState, dbChecker, type WebState } from "./health.js";
import { IdempotencyStore, requestHash } from "./idempotency.js";
import { VERSION } from "./paths.js";
import {
  buildMode,
  buildToday,
  etag,
  toChange,
  toDecision,
  toMilestone,
  toProject,
  toTask,
} from "./shape.js";
import { allowedKinds, routeSchema, specSchemaBundle, toFastifyPath } from "./spec.js";
import { kstDate } from "./today.js";
import type { VerificationInput } from "./verification.js";

// 옛 방식(CommonJS) 꾸러미라 .default 로 꺼낸다
const Ajv = AjvModule.default;
const addFormats = formatsModule.default;

export const TAGLINE = "내 일은 naeil에서";

const TASK_PATH = "/v1/tasks/{taskId}";
const HOLD_PATH = `${TASK_PATH}/hold`;
const BLOCK_PATH = `${TASK_PATH}/block`;
const REVIVE_PATH = `${TASK_PATH}/revive`;
const EMPTY_JSON_ROUTES = new Set(
  (
    [
      ["POST", HOLD_PATH],
      ["DELETE", HOLD_PATH],
      ["DELETE", BLOCK_PATH],
      ["POST", REVIVE_PATH],
      ["DELETE", TASK_PATH],
    ] as const
  ).map(([method, path]) => `${method} ${toFastifyPath(path)}`),
);

declare module "fastify" {
  interface FastifyRequest {
    key: KeyInfo | null;
    who: { actor: string; session: string | null; kind: KeyKind; hold: string | null };
  }
}

export type AppOptions = {
  // 켜 둔 채 자료 파일을 살필 때 쓰는 검사기를 바깥(server.ts)에 넘긴다
  onDbChecker?: (check: () => DbState) => void;
  logger?: boolean;
  db?: Database.Database;
  // 백업 폴더. 주면 상태 확인이 최근 백업과 마지막 복원 연습을 알려 준다
  backupDir?: string;
  // 자료 파일 자리. 주면 상태 확인이 「같은 파일이 그 자리에 있는지」까지 본다
  dbPath?: string;
  // 화면(web/dist)이 있으면 첫 주소에서 화면을 연다
  webDir?: string;
  clock?: () => Date;
};

// 바깥으로 나가는 모양은 shape.ts (브라우저 시연판도 같은 것을 씀)
export { toChange, toDecision, toMilestone, toProject, toTask } from "./shape.js";

// If-Match: 없으면 검사 안 함(작가 결정: 선택). 「*」 도 검사 안 함.
// If-Match 는 강한 비교(RFC 9110): 약한 표시(W/"…")는 맞는 것으로 치지 않는다. 여러 개를 쉼표로 보내면 하나라도 맞으면 통과.
function matchesIfMatch(header: string | undefined, current: number): boolean {
  if (header === undefined || header.trim() === "*") return true;
  return header.split(",").some((tag) => tag.trim() === `"v${current}"`);
}

// 서버 틀(Fastify)이 직접 내는 4xx 의 종류 이름
const HTTP_PROBLEMS: Record<number, [string, string]> = {
  403: ["forbidden", "열 수 없음"],
  404: ["not-found", "없음"],
  405: ["method-not-allowed", "이 주소에서 쓸 수 없는 방법"],
  413: ["too-large", "보낸 내용이 너무 큼"],
  415: ["unsupported-type", "받지 않는 내용 종류 (application/json 으로)"],
};

function sendProblem(reply: FastifyReply, err: AppError, instance?: string) {
  return reply
    .code(err.status)
    .type("application/problem+json")
    .send({
      type: `${ERROR_DOCS}#${err.slug}`,
      title: err.title,
      status: err.status,
      detail: err.message,
      ...(instance ? { instance } : {}),
    });
}

// 명세서의 additionalProperties: false 를 「조용히 지우기」가 아니라 「거절」로
function makeAjv(coerce: boolean) {
  const ajv = new Ajv({
    coerceTypes: coerce,
    useDefaults: true,
    removeAdditional: false,
    strict: false,
  });
  addFormats(ajv);
  ajv.addSchema(specSchemaBundle());
  return ajv;
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const db = options.db ?? openDb(":memory:");
  const clock = options.clock ?? (() => new Date());
  const checkDb = dbChecker(db, options.dbPath);
  options.onDbChecker?.(checkDb);
  const web: WebState = !options.webDir
    ? "off"
    : existsSync(`${options.webDir}/index.html`)
      ? "ok"
      : "missing";
  const idem = new IdempotencyStore(db, clock);
  const stores = new Map<string, Store>();
  const storeFor = (req: FastifyRequest) => {
    const ws = req.key?.workspace ?? "me";
    let s = stores.get(ws);
    if (!s) {
      s = new Store(db, ws, clock);
      stores.set(ws, s);
    }
    return s;
  };

  const app = Fastify({
    logger: options.logger ?? false,
  });
  // 본문을 쓰지 않는 할 일 동작의 빈 JSON 요청만 예외로 받는다.
  const parseJson = app.getDefaultJsonParser("error", "error");
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    const text = body.toString();
    if (!text && EMPTY_JSON_ROUTES.has(`${req.method} ${req.routeOptions.url}`)) {
      return done(null, undefined);
    }
    parseJson(req, text, done);
  });

  // 검사기를 둘로 나눈다. 본문(JSON)은 형을 바꾸지 않고 거절하고(123 → "123" 금지),
  // 주소 뒤 조건(?limit=20)과 머리말은 글자로만 오므로 숫자·참거짓으로 바꿔 읽는다.
  const bodyAjv = makeAjv(false);
  const otherAjv = makeAjv(true);
  app.setValidatorCompiler(({ schema, httpPart }) =>
    (httpPart === "body" ? bodyAjv : otherAjv).compile(schema),
  );
  app.decorateRequest("key", null);
  app.decorateRequest("who", null as unknown as FastifyRequest["who"]);

  // ── 오류는 한 가지 모양 (RFC 9457) ──
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) return sendProblem(reply, err, req.url);
    const e = err as { statusCode?: number; validation?: unknown; message: string };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      const [slug, title] = HTTP_PROBLEMS[e.statusCode] ?? ["bad-input", "입력 규칙 위반"];
      return sendProblem(reply, new AppError(e.statusCode, slug, title, e.message), req.url);
    }
    req.log.error(err);
    return sendProblem(
      reply,
      new AppError(500, "server", "서버 오류", "서버 기록을 확인하세요"),
      req.url,
    );
  });
  app.setNotFoundHandler((req, reply) =>
    sendProblem(reply, new NotFound("그런 주소는 없음"), req.url),
  );

  // ── API 키: /v1 아래는 전부 ──
  // 주소 글자(req.url)가 아닌 「찾아간 주소 틀」로 판단한다. 「/%761/tasks」 처럼 글자를 바꿔 써도
  // 같은 주소로 찾아가므로, 글자로 판단하면 API 키 검사를 건너뛴다 (2026-10-26 시험에서 발견).
  app.addHook("onRequest", async (req) => {
    if (!req.routeOptions.url?.startsWith("/v1/")) return;
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
    const key = m?.[1] ? findKey(db, m[1]) : null;
    if (!key) throw new Unauthorized();
    req.key = key;
  });
  app.addHook("preHandler", async (req) => {
    if (!req.key) return;
    // 사람 API 키로 그날 처음 부른 시각 (M1-5 사용 기록). 기록 실패가 요청을 막지 않게
    if (req.key.kind === "human") {
      try {
        new Store(db, req.key.workspace, clock).markOpened(kstDate(clock()));
      } catch (err) {
        req.log.warn({ err }, "사용 기록 실패");
      }
    }
    const session = req.headers["x-naeil-session"];
    const hold = req.headers["x-naeil-hold"];
    req.who = {
      actor: req.key.name,
      session: typeof session === "string" ? session : null,
      kind: req.key.kind,
      hold: typeof hold === "string" ? hold : null,
    };
  });
  app.addHook("onSend", async (_req, reply) => {
    if (reply.statusCode === 401) reply.header("WWW-Authenticate", "Bearer");
  });

  // 명세서 주소 하나 = 동작 하나. 입력 규칙은 명세서에서 가져온다.
  const route = (
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    specPath: string,
    handler: RouteHandlerMethod,
  ) => {
    // /v1 밖(상태 확인)은 API 키 없이 부르므로 권한표도 없다
    const who = specPath.startsWith("/v1/") ? allowedKinds(specPath, method) : null;
    return app.route({
      method,
      url: toFastifyPath(specPath),
      schema: routeSchema(specPath, method),
      // 권한표 (M2-1): 입력 검사보다 먼저 막는다. 막힌 동작은 본문이 틀려도 403
      onRequest: async (req) => {
        const kind = req.key?.kind;
        if (who && kind && !who.includes(kind)) {
          throw new Forbidden(
            `${method} ${specPath} 는 ${who.join(", ")} API 키만 부를 수 있음 (이 키: ${kind})`,
          );
        }
        const modeRequest =
          req.headers["x-naeil-mode"] === "1" &&
          ((method === "PATCH" && specPath === "/v1/tasks/{taskId}") ||
            specPath === "/v1/mode" ||
            specPath === "/v1/handoff" ||
            specPath === "/v1/tasks/{taskId}/block");
        if (modeRequest && kind !== "ai") throw new Forbidden("모드 연결에는 AI API 키가 필요해요");
        if ((modeRequest || specPath === "/v1/mode") && !storeFor(req).isOn("claude-mode")) {
          throw new RuleViolation("switch-off", "클로드 코드 모드 연결이 꺼져 있어요");
        }
      },
      handler,
    });
  };

  // 같은 요청 두 번 막기를 거쳐 만들기
  async function idempotent(
    req: FastifyRequest,
    reply: FastifyReply,
    run: () => { status: number; body: unknown; location: string | null },
  ) {
    const idemKey = req.headers["idempotency-key"];
    const key = req.key as KeyInfo;
    if (typeof idemKey === "string") {
      const hash = requestHash(req.method, req.routeOptions.url ?? req.url, {
        params: req.params,
        query: req.query,
        body: req.body,
      });
      // 생성·변경 기록·재시도 응답을 함께 저장한다. 마지막 저장이 실패해도 행이 남지 않게.
      // 시작부터 쓰기 잠금을 잡아 다른 프로세스의 같은 요청도 하나씩 처리한다.
      const { res, replayed } = db
        .transaction(() => {
          const prev = idem.find(key.workspace, key.name, idemKey, hash);
          if (prev) return { res: prev, replayed: true };
          const res = run();
          idem.save(key.workspace, key.name, idemKey, hash, res);
          return { res, replayed: false };
        })
        .immediate();
      if (res.location) reply.header("Location", res.location);
      if (replayed) reply.header("Idempotent-Replayed", "true");
      return reply.code(res.status).send(res.body);
    }
    const res = run();
    if (res.location) reply.header("Location", res.location);
    return reply.code(res.status).send(res.body);
  }

  // ── 상태 확인 (로그인 없이) ──
  // 자료가 안 읽히면 503. 자동 재시작과 알림이 이 답만 본다. 화면 파일 유무는 알려만 준다.
  route("GET", "/health", async (_req, reply) => {
    const dbState = checkDb();
    const ok = dbState === "ok";
    if (!ok) reply.code(503);
    return {
      ok,
      version: VERSION,
      checks: { db: dbState, web, backup: backupState(options.backupDir, clock()) },
    };
  });

  // ── 프로젝트 ──
  route("GET", "/v1/projects", async (req) => {
    const q = req.query as { includeTrashed?: boolean };
    return {
      items: storeFor(req).listProjects({ includeTrashed: q.includeTrashed }).map(toProject),
    };
  });

  route("POST", "/v1/projects", async (req, reply) =>
    idempotent(req, reply, () => {
      const s = storeFor(req);
      const id = s.createProject(req.who, (req.body as { name: string }).name);
      return {
        status: 201,
        body: toProject(s.getProject(id) as Project),
        location: `/v1/projects/${id}`,
      };
    }),
  );

  route("GET", "/v1/projects/{projectId}", async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const p = storeFor(req).getProject(projectId);
    if (!p) throw new NotFound(`프로젝트가 없음: ${projectId}`);
    return reply.header("ETag", etag(p)).send(toProject(p));
  });

  route("PATCH", "/v1/projects/{projectId}", async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const s = storeFor(req);
    const before = s.getProject(projectId);
    if (!before) throw new NotFound(`프로젝트가 없음: ${projectId}`);
    const ifMatch = req.headers["if-match"];
    const header = typeof ifMatch === "string" ? ifMatch : undefined;
    if (!matchesIfMatch(header, before.version)) throw new VersionMismatch();
    s.updateProject(
      req.who,
      projectId,
      req.body as ProjectPatch,
      header === undefined ? undefined : before.version,
    );
    const updated = s.getProject(projectId) as Project;
    return reply.header("ETag", etag(updated)).send(toProject(updated));
  });

  route("DELETE", "/v1/projects/{projectId}", async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    storeFor(req).trashProject(req.who, projectId);
    return reply.code(204).send();
  });

  route("POST", "/v1/projects/{projectId}/revive", async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const s = storeFor(req);
    s.reviveProject(req.who, projectId);
    const p = s.getProject(projectId) as Project;
    return reply.header("ETag", etag(p)).send(toProject(p));
  });

  // ── 마일스톤 ──
  route("GET", "/v1/projects/{projectId}/milestones", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return { items: storeFor(req).listMilestones(projectId).map(toMilestone) };
  });

  route("POST", "/v1/projects/{projectId}/milestones", async (req, reply) =>
    idempotent(req, reply, () => {
      const { projectId } = req.params as { projectId: string };
      const body = req.body as { name: string; dueAt?: string | null };
      const s = storeFor(req);
      const id = s.createMilestone(req.who, projectId, body.name, body.dueAt);
      return { status: 201, body: toMilestone(s.getMilestone(id) as Milestone), location: null };
    }),
  );

  route("PATCH", "/v1/milestones/{milestoneId}", async (req, reply) => {
    const { milestoneId } = req.params as { milestoneId: string };
    const s = storeFor(req);
    const before = s.getMilestone(milestoneId);
    if (!before) throw new NotFound(`마일스톤이 없음: ${milestoneId}`);
    const ifMatch = req.headers["if-match"];
    const header = typeof ifMatch === "string" ? ifMatch : undefined;
    if (!matchesIfMatch(header, before.version)) throw new VersionMismatch();
    s.updateMilestone(
      req.who,
      milestoneId,
      req.body as MilestonePatch,
      header === undefined ? undefined : before.version,
    );
    const updated = s.getMilestone(milestoneId) as Milestone;
    return reply.header("ETag", etag(updated)).send(toMilestone(updated));
  });

  route("DELETE", "/v1/milestones/{milestoneId}", async (req, reply) => {
    const { milestoneId } = req.params as { milestoneId: string };
    storeFor(req).trashMilestone(req.who, milestoneId);
    return reply.code(204).send();
  });

  // ── 할 일 ──
  const sendTask = (req: FastifyRequest, reply: FastifyReply, id: string, opts = {}) => {
    const t = storeFor(req).getTask(id, opts) as Task;
    return reply.header("ETag", etag(t)).send(toTask(t));
  };

  route("GET", "/v1/tasks", async (req) => {
    const q = req.query as {
      projectId?: string;
      milestoneId?: string;
      status?: Status;
      blockedReason?: BlockedReason;
      includeTrashed?: boolean;
      limit: number;
      cursor?: string;
    };
    const after = q.cursor
      ? decodeCursor<{ c: string; i: string }>(
          q.cursor,
          (v) => typeof v?.c === "string" && typeof v?.i === "string",
        )
      : undefined;
    const rows = storeFor(req).listTasks({
      ...q,
      limit: q.limit + 1,
      after: after ? { createdAt: after.c, id: after.i } : undefined,
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toTask),
      nextCursor:
        rows.length > q.limit && last ? encodeCursor({ c: last.created_at, i: last.id }) : null,
    };
  });

  route("POST", "/v1/tasks", async (req, reply) =>
    idempotent(req, reply, () => {
      const s = storeFor(req);
      const id = s.createTask(req.who, req.body as Parameters<Store["createTask"]>[1]);
      return { status: 201, body: toTask(s.getTask(id) as Task), location: `/v1/tasks/${id}` };
    }),
  );

  route("GET", "/v1/tasks/{taskId}", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    if (!storeFor(req).getTask(taskId)) throw new NotFound(`할 일이 없음: ${taskId}`);
    return sendTask(req, reply, taskId);
  });

  route("PATCH", "/v1/tasks/{taskId}", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    const ifMatch = req.headers["if-match"];
    const s = storeFor(req);
    const before = s.getTask(taskId);
    if (!before) throw new NotFound(`할 일이 없음: ${taskId}`);
    const header = typeof ifMatch === "string" ? ifMatch : undefined;
    if (!matchesIfMatch(header, before.version)) throw new VersionMismatch();
    // 읽은 판 번호를 같이 넘겨, 검사와 고치기 사이에 다른 요청이 끼어도 덮어쓰지 않게
    s.updateTask(
      req.who,
      taskId,
      req.body as TaskPatch,
      header === undefined ? undefined : before.version,
    );
    return sendTask(req, reply, taskId);
  });

  route("DELETE", TASK_PATH, async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    storeFor(req).trash(req.who, taskId);
    return reply.code(204).send();
  });

  route("PUT", "/v1/tasks/{taskId}/ops-issue", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    const { url } = req.body as { url: string | null };
    storeFor(req).setOpsIssue(req.who, taskId, url);
    return sendTask(req, reply, taskId);
  });

  route("GET", "/v1/tasks/{taskId}/verification", async (req) => {
    const { taskId } = req.params as { taskId: string };
    return { items: storeFor(req).listVerificationRuns(taskId) };
  });

  route("GET", "/v1/tasks/{taskId}/verification-status", async (req) => {
    const { taskId } = req.params as { taskId: string };
    return storeFor(req).verificationStatus(taskId);
  });

  route("PUT", "/v1/tasks/{taskId}/fix-commit", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    const { commit } = req.body as { commit: string | null };
    storeFor(req).setFixCommit(req.who, taskId, commit);
    return sendTask(req, reply, taskId);
  });

  route("POST", "/v1/tasks/{taskId}/verification", async (req) => {
    const { taskId } = req.params as { taskId: string };
    return storeFor(req).recordVerification(req.who, taskId, req.body as VerificationInput);
  });

  route("PUT", "/v1/tasks/{taskId}/block", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    const b = req.body as { reason: BlockedReason; heldBy?: string; note?: string };
    storeFor(req).block(req.who, taskId, b.reason, b.heldBy, b.note);
    return sendTask(req, reply, taskId);
  });

  route("DELETE", BLOCK_PATH, async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    storeFor(req).unblock(req.who, taskId);
    return sendTask(req, reply, taskId);
  });

  // 잡기와 놓기 (M2-2). 번호는 이 응답에만 나온다
  route("POST", HOLD_PATH, async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    const h = storeFor(req).hold(req.who, taskId);
    return reply.code(200).send({ taskId, ...h });
  });

  route("DELETE", HOLD_PATH, async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    storeFor(req).release(req.who, taskId);
    return reply.code(204).send();
  });

  route("POST", REVIVE_PATH, async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    storeFor(req).revive(req.who, taskId);
    return sendTask(req, reply, taskId);
  });

  // ── 변경 기록 (읽기만) ──
  route("GET", "/v1/changes", async (req) => {
    const { cursor, limit, ...filter } = req.query as ChangeFilter & {
      limit: number;
      cursor?: string;
    };
    const before = cursor
      ? decodeCursor<{ i: number }>(cursor, (v) => Number.isInteger(v?.i))
      : undefined;
    const q = { limit };
    const rows = storeFor(req).listChanges({ ...filter, limit: limit + 1, beforeId: before?.i });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toChange),
      nextCursor: rows.length > q.limit && last ? encodeCursor({ i: last.id }) : null,
    };
  });

  // ── 오늘 (M1-7): 지금 할 것, 내가 정할 것, 마감 가까운 것을 서버가 계산 ──
  const todayBody = (req: FastifyRequest, day: string) => buildToday(storeFor(req), day, clock());

  route("GET", "/v1/today", async (req) => {
    const q = req.query as { day?: string };
    return todayBody(req, q.day ?? kstDate(clock()));
  });

  route("GET", "/v1/mode", async (req) => {
    const now = clock();
    return buildMode(storeFor(req), kstDate(now), now);
  });

  route("PUT", "/v1/today", async (req) => {
    const q = req.query as { day?: string };
    const day = q.day ?? kstDate(clock());
    const b = req.body as { pinnedTaskId: string | null; skipped: string[] };
    storeFor(req).setDay(day, b);
    return todayBody(req, day);
  });

  // ── 결정함 (M1-4) ──
  route("GET", "/v1/decisions", async (req) => {
    const q = req.query as { open?: boolean; limit: number };
    return { items: storeFor(req).listDecisions(q).map(toDecision) };
  });

  route("GET", "/v1/tasks/{taskId}/decision", async (req) => {
    const { taskId } = req.params as { taskId: string };
    const s = storeFor(req);
    if (!s.getTask(taskId)) throw new NotFound(`할 일이 없음: ${taskId}`);
    const d = s.getDecision(taskId);
    if (!d) throw new NotFound("이 할 일에 정할 것이 없음");
    return toDecision(d);
  });

  route("PUT", "/v1/tasks/{taskId}/decision", async (req) => {
    const { taskId } = req.params as { taskId: string };
    const s = storeFor(req);
    s.askDecision(req.who, taskId, req.body as Parameters<Store["askDecision"]>[2]);
    return toDecision(s.getDecision(taskId) as Decision);
  });

  route("POST", "/v1/tasks/{taskId}/decision/answer", async (req) => {
    const { taskId } = req.params as { taskId: string };
    const b = req.body as { answer: string; note?: string };
    const s = storeFor(req);
    s.answerDecision(req.who, taskId, b.answer, b.note);
    return toDecision(s.getDecision(taskId) as Decision);
  });

  // ── 인수인계 문서 (M1-4) ──
  route("GET", "/v1/handoff", async (req) => {
    const q = req.query as { projectId?: string; milestoneId?: string; taskId?: string };
    const s = storeFor(req);
    if (!s.isOn("handoff")) {
      throw new RuleViolation(
        "switch-off",
        "인수인계 문서 기능이 꺼져 있음. 설정에서 켜면 바로 됨",
      );
    }
    const given = [q.projectId, q.milestoneId, q.taskId].filter(Boolean).length;
    if (given !== 1) throw new BadInput("projectId, milestoneId, taskId 중 하나만");
    const out = buildHandoff(s, q, clock());
    if (!out) throw new NotFound("대상이 없음");
    return out;
  });

  // ── 날짜별 사용 기록 (M1-5) ──
  route("GET", "/v1/usage", async (req) => {
    const q = req.query as { since?: string; until?: string };
    const until = q.until ?? kstDate(clock());
    const since =
      q.since ?? kstDate(new Date(Date.parse(`${until}T00:00:00+09:00`) - 6 * 86_400_000));
    if (since > until) throw new BadInput("since 가 until 보다 뒤");
    const span = (Date.parse(until) - Date.parse(since)) / 86_400_000;
    if (span > 92) throw new BadInput("한 번에 93일까지");
    return { items: storeFor(req).usage(since, until) };
  });

  // ── 기능 스위치 (M1-4) ──
  route("GET", "/v1/settings", async (req) => ({ items: storeFor(req).listSettings() }));

  route("PUT", "/v1/settings/{name}", async (req) => {
    const { name } = req.params as { name: string };
    const b = req.body as { enabled: boolean; reason?: string };
    return storeFor(req).setSetting(req.who, name, b.enabled, b.reason);
  });

  // ── 화면 ──
  if (options.webDir && web === "ok") {
    app.register(fastifyStatic, { root: options.webDir, prefix: "/" });
  } else if (web === "missing") {
    // 화면을 굽지 않고 켰을 때, 첫 주소에서 이유를 바로 보이게 한다 (예전엔 말없이 JSON 만 나왔다)
    app.get("/", async (_req, reply) =>
      reply
        .code(503)
        .type("text/html; charset=utf-8")
        .send(
          `<!doctype html><meta charset="utf-8"><title>naeil</title><p>화면 파일이 없습니다. 저장소에서 <code>npm run build</code> 를 한 뒤 다시 켜 주세요.</p>`,
        ),
    );
  } else {
    app.get("/", async () => ({ name: "naeil", tagline: TAGLINE }));
  }

  return app;
}
