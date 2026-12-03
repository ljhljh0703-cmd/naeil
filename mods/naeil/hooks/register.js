const OFFLINE = "작업판에 연결 안 됨";
const SWITCH_OFF = "클로드 코드 모드 연결이 꺼져 있어요";
const USAGE = "/naeil 끝, 막힘 <이유>, 이어하기, 숨기기, 보이기";

function inOneLine(text) {
  const clean = String(text ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  const chars = Array.from(clean);
  return chars.length > 28 ? chars.slice(0, 27).join("") + "…" : clean;
}

function statusLine(data) {
  const title = inOneLine(data.now?.title) || "없음";
  const current = data.now?.externalText === true ? "[자료] 「" + title + "」" : title;
  const progress = data.milestone ? data.milestone.done + "/" + data.milestone.total : "없음";
  const holding = data.heldSessions.length;
  const first = holding ? inOneLine(data.heldSessions[0]) : "없음";
  const sessions = holding > 1 ? first + " 외 " + (holding - 1) + "개" : first;
  return "지금 할 것 " + current + " | 진행 " + progress + " | 잡은 세션 " + sessions
    + " | 작가 차례 " + data.authorWaiting + "건";
}

function decode(result) {
  const message = result.content?.find((item) => item.type === "text")?.text ?? "";
  const json = message.startsWith("[주의]") ? message.slice(message.indexOf("\n") + 1) : message;
  let body;
  try {
    body = JSON.parse(json);
  } catch {
    if (!result.isError) throw new Error(OFFLINE);
  }
  if (!result.isError) return { body };
  if (body?.type?.endsWith("/switch-off")) return { error: SWITCH_OFF, off: true };
  return { error: body?.detail ?? OFFLINE };
}

async function call($, state, tool, args) {
  try {
    if (!state.board) {
      const connection = await $.mcp.connect("board");
      if (!connection.isConnected) return { error: OFFLINE };
      state.board = connection.server;
    }
    return decode(await $.mcp.call(state.board, tool, args));
  } catch {
    state.board = undefined;
    return { error: OFFLINE };
  }
}

async function refresh($, state) {
  if (!state.refreshing) {
    state.refreshing = call($, state, "getMode").then((result) => {
      state.current = result;
      state.refreshing = undefined;
      $.ui.invalidate("ui.render");
      return result;
    });
  }
  return state.refreshing;
}

export function register(on) {
  const state = { hidden: false, board: undefined, current: undefined, refreshing: undefined };
  const reply = (text) => ({ text, isTextDisplayOnly: true });

  on("session.start", async ($, event, next) => {
    await $.command.register({ name: "naeil", description: "오늘 할 일을 보거나 갱신해요" });
    $.clock.after(0, () => refresh($, state));
    $.clock.every(5000, () => refresh($, state));
    return next(event);
  });

  on("ui.render", { component: "AbovePrompt" }, ($, event, next) => {
    const { hidden, current } = state;
    if (hidden || !current || current.off) return next(event);
    const { Text } = $.ui.resolve(event);
    return Text({ children: [current.error ? OFFLINE : statusLine(current.body)], wrap: "truncate-end" });
  });

  on("command.run", { command: "naeil" }, async ($, event) => {
    const input = (event.args ?? "").trim();
    const command = input.split(/\s/, 1)[0];
    const args = input.slice(command.length).trim();
    if ((command === "숨기기" || command === "보이기") && !args) {
      state.hidden = command === "숨기기";
      $.ui.invalidate("ui.render");
      return reply(state.hidden ? "이 세션에서 한 줄을 숨겼어요" : "이 세션에서 한 줄을 보여요");
    }
    if (!["끝", "막힘", "이어하기"].includes(command)) return reply(USAGE);

    const target = state.current?.body?.now?.id;
    const status = await refresh($, state);
    if (status.error) return reply(status.error);
    const taskId = status.body.now?.id;
    if (!taskId) return reply("지금 할 일이 없어요");
    if (command !== "이어하기" && target !== taskId) {
      return reply("지금 할 일을 확인하고 다시 실행해요");
    }
    if (command === "이어하기" && !args) {
      const result = await call($, state, "getHandoff", { taskId });
      return reply(result.error ?? result.body.text);
    }
    if (command === "끝" && !args) {
      const result = await call($, state, "updateTask", { taskId, body: { status: "done" } });
      if (result.error) return reply(result.error);
      await refresh($, state);
      return reply(result.body.status === "done" ? "할 일을 완료했어요" : "작가 확인을 기다려요");
    }
    if (command === "막힘" && args) {
      const result = await call($, state, "blockTask", { taskId, body: { reason: "tech", note: args } });
      if (result.error) return reply(result.error);
      await refresh($, state);
      return reply("막힌 이유를 남겼어요");
    }
    return reply(USAGE);
  });
}
