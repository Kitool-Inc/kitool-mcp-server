import { chmodSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const target = resolve("dist/index.js");
if (existsSync(target)) {
  try {
    chmodSync(target, 0o755);
  } catch {
    // No-op on filesystems where POSIX mode bits are unsupported
  }
}
