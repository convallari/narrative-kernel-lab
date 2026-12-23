import { parentPort,workerData } from "node:worker_threads";
import { builtinCases, type DialogueCase } from "../experiments/dialogue-suite.ts";
import { runSuite } from "../experiments/dialogue-regression.ts";

if (parentPort) {
  const { suite, saved, variants } = workerData as {
    suite:string; saved:DialogueCase[]; variants:Parameters<typeof runSuite>[1];
  };
  const cases = suite==="saved" || suite.startsWith("design-") ? saved : builtinCases().filter(c=>suite==="all" || c.spec.id===suite);
  if (!cases.length) throw new Error("当前测试集为空");
  parentPort.postMessage(runSuite(cases,variants));
}
