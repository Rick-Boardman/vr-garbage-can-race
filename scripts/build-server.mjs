// Builds src/server.js into the one file Magna's room server runs, and names it
// by its content. The page asks for exactly that build, so a rider with an older
// page is told to reload and never races by other rules.
//   node scripts/build-server.mjs <Core checkout>   writes the file and src/server-version.js
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, transform } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

export async function buildServer() {
  // Minified only once the page's own code is gone: the minifier picks its names by everything
  // it sees, and a change the server never runs must not make another build.
  const made = await build({
    entryPoints: [path.join(root, "src/server.js")], absWorkingDir: root,
    bundle: true, format: "esm", platform: "node", target: "node22", legalComments: "none", write: false,
  });
  const small = await transform(made.outputFiles[0].text, { format: "esm", target: "node22", minify: true, legalComments: "none" });
  const code = Buffer.from(small.code);
  return { code, version: createHash("sha256").update(code).digest("hex").slice(0, 16) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const core = process.argv[2];
  if (!core) throw new Error("Name the Magna Core checkout to write the server's file to.");
  const { code, version } = await buildServer();
  const folder = path.join(core, "tools/estate-rooms/games/garbage-can-race");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${version}.mjs`), code);
  await writeFile(path.join(root, "src/server-version.js"),
    `// Written by scripts/build-server.mjs: the build of src/server.js this page races by.\nexport const SERVER_VERSION = "${version}";\n`);
  console.log(`${version} (${Math.round(code.length / 1024)} KB)`);
}
