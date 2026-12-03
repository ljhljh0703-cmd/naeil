// API 키 명령 (작가 결정 2026-10-25: 도구별 API 키 3장)
//   npm run key -- new author     화면용 (사람)
//   npm run key -- new claude     Claude 세션용 (AI)
//   npm run key -- new codex      Codex 세션용 (AI)
//   npm run key -- new ci-naeil --kind ci   그 밖의 이름은 종류를 밝힌다: human, ai, ci (자동 검사)
//   npm run key -- revoke claude  폐기 (잃어버렸거나 바꿀 때)
//   npm run key -- list           목록 (키 원문은 다시 못 봄)
import { createKey, KEY_KINDS, type KeyKind, KNOWN_KINDS, listKeys, revokeKey } from "../auth.js";
import { loadConfig } from "../config.js";
import { openDb } from "../db/connection.js";
import { loadEnv } from "../paths.js";
import { addToLedger, ledgerPathFor, syncRevocations } from "../revocations.js";

const args = process.argv.slice(2);
const kindAt = args.indexOf("--kind");
const kindArg = kindAt >= 0 ? args.splice(kindAt, 2)[1] : undefined;
const [cmd, name] = args;
loadEnv();
const config = loadConfig();
console.error(`자료 파일: ${config.dbPath}`);
const db = openDb(config.dbPath);
const ledger = ledgerPathFor(config.dbPath);
syncRevocations(db, ledger);

function usage(): never {
  console.error("쓰는 법: npm run key -- new <이름> [--kind human|ai|ci] | revoke <이름> | list");
  process.exit(1);
}

try {
  if (cmd === "new" && name) {
    const kind = (kindArg ?? KNOWN_KINDS[name]) as KeyKind | undefined;
    if (!kind || !KEY_KINDS.includes(kind)) {
      console.error(
        `「${name}」 은 종류를 밝혀 주세요: --kind human (사람) | ai (AI 세션) | ci (자동 검사)`,
      );
      process.exit(1);
    }
    const key = createKey(db, name, "me", kind);
    console.log(
      `\n「${name}」 API 키, 종류 ${kind} (지금 한 번만 보입니다. 바로 복사해 두세요)\n\n  ${key}\n`,
    );
    console.log(
      "어디에 넣나: 화면은 첫 화면의 API 키 칸, AI 세션은 그 도구 설정 파일의 NAEIL_API_KEY.",
    );
    console.log(
      "저장소(깃허브)에는 절대 올리지 마세요. 잃어버리면 revoke 후 새로 만들면 됩니다.\n",
    );
  } else if (cmd === "revoke" && name) {
    const revoked = revokeKey(db, name);
    if (revoked) {
      // 자료 파일 밖 명부에도 적어, 백업에서 되살려도 다시 통하지 않게 한다
      addToLedger(ledger, [revoked]);
      console.log(`「${name}」 API 키를 폐기했습니다. 폐기 키 목록: ${ledger}`);
    } else {
      console.log(`살아 있는 「${name}」 API 키가 없습니다.`);
    }
  } else if (cmd === "list") {
    for (const k of listKeys(db)) {
      console.log(
        `${k.name.padEnd(10)} ${k.kind.padEnd(5)} 만든 날 ${k.created_at}  ${k.revoked_at ? `폐기 ${k.revoked_at}` : "사용 중"}`,
      );
    }
  } else {
    usage();
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
