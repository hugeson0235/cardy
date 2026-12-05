import { cp, mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const bundle = fileURLToPath(new URL("../dist/", import.meta.url))
const destination = fileURLToPath(new URL("../../ledger/static/", import.meta.url))
const assets = join(bundle, "static", "ui")
if (!(await stat(assets)).isDirectory()) throw new Error("Run npm run build first.")

await mkdir(destination, { recursive: true })
const staging = await mkdtemp(join(destination, ".ui-"))
try {
  // Publish hashed assets first so the new entry page can be swapped in atomically.
  await cp(assets, join(destination, "ui"), { recursive: true, force: false })
  const brand = join(bundle, "static", "brand")
  if (await stat(brand).catch((error) => {
    if (error.code !== "ENOENT") throw error
    return null
  })) {
    await cp(brand, join(destination, "brand"), { recursive: true })
  }
  await cp(join(bundle, "index.html"), join(staging, "index.html"))
  await rename(join(staging, "index.html"), join(destination, "ui-index.html"))
} finally {
  await rm(staging, { recursive: true, force: true })
}
