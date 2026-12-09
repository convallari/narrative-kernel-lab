import { runRedTeam } from "../src/index.ts";

const reports = runRedTeam();

console.log("红队攻击连击：尝试用 8 种非法提案攻破确定性内核\n");

for (const item of reports) {
  const verdict = item.blocked ? "REJECTED" : "LEAKED";
  const code = item.errorCode ?? "无错误码";
  console.log(
    `${String(item.id).padStart(2, "0")}  ${item.name}`,
  );
  console.log(
    `    ${verdict}  错误码=${code}  预期=${item.expectedCode}  r${item.revisionBefore}→r${item.revisionAfter}`,
  );
}

const blockedCount = reports.filter((item) => item.blocked).length;
const exactCount = reports.filter((item) => item.codeMatches).length;
const allRolledBack = reports.every(
  (item) => item.revisionAfter === item.revisionBefore,
);

console.log("\n———— 汇总 ————");
console.log(`拦截：${blockedCount}/${reports.length}`);
console.log(`错误码精确匹配：${exactCount}/${reports.length}`);
console.log(`驳回回合均未推进修订：${allRolledBack ? "是" : "否"}`);

if (blockedCount !== reports.length || exactCount !== reports.length || !allRolledBack) {
  process.exitCode = 1;
}
