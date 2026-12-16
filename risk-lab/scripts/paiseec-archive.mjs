import { existsSync, readFileSync } from "node:fs";
import { enqueueReplay } from "../protocol/replays.mjs";
export function archivePaiseec(row) {
  enqueueReplay(process.env.RISK_DATA_DIR || ".data", row, {
    name: "Paiseec W3 · 美国经销商",
    brand: "Paiseec",
    domains: ["paiseec.com"],
  });
}
export function syncPaiseec() {
  for (const platform of ["doubao", "deepseek"]) {
    for (const turn of [0, 1, 2, "follow"]) {
      const path = `.data/paiseec/${platform}-${turn}.json`;
      if (!existsSync(path)) continue;
      const row = JSON.parse(readFileSync(path));
      if (row.platform !== platform) throw Error("平台不匹配");
      if (
        turn === "follow" &&
        (!row.conversationUrl ||
          row.conversationUrl !==
            JSON.parse(readFileSync(`.data/paiseec/${platform}-0.json`))
              .conversationUrl)
      )
        throw Error("追问会话不匹配");
      archivePaiseec(row);
    }
  }
}
