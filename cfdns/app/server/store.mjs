// The API token lives in one file readable only by the app's own user.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function createStore(dir) {
  const file = join(dir, "token.json");
  return {
    async get() {
      try {
        return JSON.parse(await readFile(file, "utf8")).token || null;
      } catch (err) {
        if (err.code === "ENOENT" || err instanceof SyntaxError) return null;
        throw err;
      }
    },
    async set(token) {
      await mkdir(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      await rm(tmp, { force: true });
      await writeFile(tmp, JSON.stringify({ token }), { mode: 0o600 });
      await rename(tmp, file);
    },
    clear: () => rm(file, { force: true }),
  };
}
