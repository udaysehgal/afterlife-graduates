import { copyFile, mkdir } from "node:fs/promises";

for (const directory of ["dist/data", "dist/lib"]) {
  await mkdir(directory, { recursive: true });
}

for (const file of ["index.html", "favicon.svg", "lib/metrics.mjs", "data/cohort.json"]) {
  await copyFile(file, `dist/${file}`);
}
