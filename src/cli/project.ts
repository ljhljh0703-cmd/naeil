// 프로젝트 이름 정리 명령 (서버 컴퓨터에서). 화면에서도 이름은 바꿀 수 있다
//   npm run project -- list                         프로젝트 목록
//   npm run project -- rename "<지금 이름>" "<새 이름>"
//   npm run project -- merge "<합칠 프로젝트>" "<남길 프로젝트>"   마일스톤, 할 일, 출처를 옮기고 빈 쪽은 휴지통으로
//   npm run project -- tag "<이름>" "<짧은 이름>" [색]   표지 (색: red orange yellow green teal blue purple pink gray)
//   npm run project -- category "<이름>" <분류>   분류 (game ax job writing study tool, 지우려면 none)
//   npm run project -- add "<이름>" [분류] [짧은 이름]   새 프로젝트
//   npm run project -- trash "<이름>"   휴지통으로 (안의 마일스톤과 할 일도 같이, 화면 휴지통에서 되살림. 가져오기도 그 출처를 건너뜀)
import { loadConfig } from "../config.js";
import { openDb } from "../db/connection.js";
import {
  PROJECT_CATEGORIES,
  PROJECT_COLORS,
  type ProjectCategory,
  type ProjectColor,
  Store,
} from "../db/store.js";
import { loadEnv } from "../paths.js";

const [cmd, a, b] = process.argv.slice(2);
loadEnv();
const config = loadConfig();
console.error(`자료 파일: ${config.dbPath}`);
const store = new Store(openDb(config.dbPath));
const who = { actor: "author-cli", session: null, kind: "human" as const };

function find(name: string | undefined) {
  const p = name ? store.findProjectByName(name) : undefined;
  if (!p) {
    console.error(`「${name ?? ""}」 이름의 프로젝트가 없습니다. npm run project -- list 로 확인`);
    process.exit(1);
  }
  return p;
}

try {
  if (cmd === "list") {
    for (const p of store.listProjects())
      console.log(
        `${p.name}${p.short_name ? `  [${p.short_name}${p.color ? ` ${p.color}` : ""}]` : ""}`,
      );
  } else if (cmd === "rename" && a && b) {
    store.updateProject(who, find(a).id, { name: b });
    console.log(`「${a}」 → 「${b}」`);
  } else if (cmd === "tag" && a && b) {
    const color = process.argv[5] as ProjectColor | undefined;
    if (color && !PROJECT_COLORS.includes(color)) {
      console.error(`색은 ${PROJECT_COLORS.join(", ")} 중 하나`);
      process.exit(1);
    }
    if (/\s/.test(b) || b.length > 6) {
      console.error("짧은 이름은 띄어쓰기 없이 6자까지");
      process.exit(1);
    }
    store.updateProject(who, find(a).id, { shortName: b, ...(color ? { color } : {}) });
    console.log(`「${a}」 표지: ${b}${color ? ` (${color})` : ""}`);
  } else if (cmd === "category" && a && b) {
    if (b !== "none" && !PROJECT_CATEGORIES.includes(b as ProjectCategory)) {
      console.error(`분류는 ${PROJECT_CATEGORIES.join(", ")} 또는 none`);
      process.exit(1);
    }
    store.updateProject(who, find(a).id, {
      category: b === "none" ? null : (b as ProjectCategory),
    });
    console.log(`「${a}」 분류: ${b}`);
  } else if (cmd === "add" && a) {
    if (store.findProjectByName(a)) {
      console.log(`「${a}」 는 이미 있음`);
    } else {
      const cat = b && b !== "none" ? (b as ProjectCategory) : null;
      if (cat && !PROJECT_CATEGORIES.includes(cat)) {
        console.error(`분류는 ${PROJECT_CATEGORIES.join(", ")} 또는 none`);
        process.exit(1);
      }
      const short = process.argv[5];
      const id = store.createProject(who, a);
      store.updateProject(who, id, { category: cat, ...(short ? { shortName: short } : {}) });
      console.log(`새 프로젝트 「${a}」${cat ? ` (${cat})` : ""}${short ? ` [${short}]` : ""}`);
    }
  } else if (cmd === "trash" && a) {
    store.trashProject(who, find(a).id);
    console.log(`「${a}」 휴지통으로`);
  } else if (cmd === "merge" && a && b) {
    const r = store.mergeProjects(who, find(a).id, find(b).id);
    console.log(
      `「${a}」 를 「${b}」 에 합침: 마일스톤 ${r.milestones}개, 할 일 ${r.tasks}개. 빈 「${a}」 는 휴지통에`,
    );
  } else {
    console.error(
      '쓰는 법: npm run project -- list | rename "<지금 이름>" "<새 이름>" | merge "<합칠 것>" "<남길 것>" | tag "<이름>" "<짧은 이름>" [색] | category "<이름>" <분류> | add "<이름>" [분류] [짧은 이름] | trash "<이름>"',
    );
    process.exit(1);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
