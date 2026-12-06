import { cp, mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const bundle = fileURLToPath(new URL("../dist/", import.meta.url))
const destination = fileURLToPath(new URL("../../ledger/static/", import.meta.url))
const assets = join(bundle, "static", "ui")
const publishedAssets = join(destination, "ui")
if (!(await stat(assets)).isDirectory()) throw new Error("Run npm run build first.")

await mkdir(destination, { recursive: true })
const staging = await mkdtemp(join(destination, ".ui-"))
try {
  // Publish hashed assets first so the new entry page can be swapped in atomically.
  await cp(assets, publishedAssets, { recursive: true, force: false })
  await cp(join(bundle, "index.html"), join(staging, "index.html"))
  await rename(join(staging, "index.html"), join(destination, "ui-index.html"))

  const currentAssets = new Set(await readdir(assets))
  for (const name of await readdir(publishedAssets)) {
    if (!currentAssets.has(name)) await rm(join(publishedAssets, name), { recursive: true, force: true })
  }
} finally {
  await rm(staging, { recursive: true, force: true })
}
