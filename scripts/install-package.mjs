import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function installPackage(root, requestedTarball) {
  const packageRoot = join(root, "package");
  const installRoot = join(root, "install");

  let tarball;
  if (requestedTarball) {
    tarball = resolve(requestedTarball);
  } else {
    await mkdir(packageRoot);
    const packed = await execFileAsync(
      "npm",
      ["pack", "--json", "--pack-destination", packageRoot],
      {
        cwd: process.cwd(),
      },
    );
    const result = JSON.parse(packed.stdout);
    const filename = result[0]?.filename;
    if (typeof filename !== "string") {
      throw new Error("npm pack did not report a package filename");
    }
    tarball = join(packageRoot, filename);
  }

  await readFile(tarball);
  await execFileAsync(
    "npm",
    ["install", "--prefix", installRoot, "--ignore-scripts", "--no-audit", "--no-fund", tarball],
    { cwd: root },
  );

  const executable =
    process.platform === "win32"
      ? join(installRoot, "node_modules", ".bin", "agentrinse.cmd")
      : join(installRoot, "node_modules", ".bin", "agentrinse");
  return { tarball, installRoot, executable };
}
