// Copies lambda/index.js into infra/template.yaml, so one uploaded file creates everything.
const fs = require("node:fs");
const path = require("node:path");
const TEMPLATE = path.join(__dirname, "../infra/template.yaml");
const read = (file) => fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");

function build() {
  const code = read(path.join(__dirname, "../lambda/index.js")).trimEnd()
    .split("\n").map((line) => (line ? " ".repeat(10) + line : "")).join("\n");
  return read(TEMPLATE).replace(/(        ZipFile: \|\n)[\s\S]*?(?=\n\nOutputs:)/, (_all, start) => start + code);
}

if (require.main === module) fs.writeFileSync(TEMPLATE, build());
module.exports = { build, current: () => read(TEMPLATE) };
