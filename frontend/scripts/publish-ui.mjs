import { access, cp, mkdir, rename, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const dist = fileURLToPath(new URL("../dist/", import.meta.url))
const target = fileURLToPath(new URL("../../ledger/static/", import.meta.url))
const assets = join(target, "ui")

async function publish() {
  try {
    await access(join(dist, "index.html"))
    if (!(await stat(join(dist, "static/ui"))).isDirectory()) throw new Error()
  } catch {
    throw new Error("Missing build files in dist/. Run npm run build before publishing.")
  }
  await mkdir(target, { recursive: true })
  const stage = join(target, ".publish-ui")
  try {
    await mkdir(stage)
  } catch (error) {
    if (error.code !== "EEXIST") throw error
    throw new Error("Another publish is in progress or was interrupted. Check " + stage)
  }
  let hasBackup = false
  let installedAssets = false
  let cleanStage = true
  try {
    await cp(join(dist, "static/ui"), join(stage, "ui"), { recursive: true })
    await cp(join(dist, "index.html"), join(stage, "index.html"))
    try {
      await rename(assets, join(stage, "previous"))
      hasBackup = true
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
    await rename(join(stage, "ui"), assets)
    installedAssets = true
    await rename(join(stage, "index.html"), join(target, "ui-index.html"))
  } catch (error) {
    try {
      if (installedAssets) await rm(assets, { recursive: true })
      if (hasBackup) await rename(join(stage, "previous"), assets)
    } catch (recoveryError) {
      cleanStage = false
      throw new Error("Publish rollback failed. Staged files remain in " + stage, { cause: recoveryError })
    }
    throw error
  } finally {
    if (cleanStage) await rm(stage, { force: true, recursive: true })
  }
}

publish().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
