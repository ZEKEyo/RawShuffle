const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const srcDir = path.join(root, "src");
const distDir = path.join(root, "dist");

function copyRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

for (const target of ["chrome", "firefox", "safari"]) {
  const out = path.join(distDir, target);
  fs.rmSync(out, { recursive: true, force: true });
  copyRecursive(srcDir, out);
  fs.copyFileSync(
    path.join(root, "manifests", `manifest.${target}.json`),
    path.join(out, "manifest.json")
  );
  console.log(`[RawShuffle] Built dist/${target}`);
}
