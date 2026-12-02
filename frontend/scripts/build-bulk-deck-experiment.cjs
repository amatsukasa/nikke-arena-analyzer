// Build the offline benchmark with the TypeScript compiler already in this project.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..", "..");
const destination = path.resolve(process.argv[2] ?? "");
const relative = path.relative(root, destination);
if (!process.argv[2] || !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) {
  throw new Error("Use an output directory outside the repository.");
}
const sources = ["deckAnalysisPanel", "bulkDeckGrouping", "bulkDeckImage", "bulkDeckProfile"];
const modules = sources.map(name => {
  const source = fs.readFileSync(path.join(root, "frontend", "src", "lib", name + ".ts"), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return JSON.stringify(name) + ":function(require,module,exports){\n" + output + "\n}";
});
const bundle = "(() => {const modules = {" + modules.join(",\n") + "};const cache = {};" +
  "function load(id){const name=id.replace(/^\\.\\//,'');if(!cache[name]){const module={exports:{}};" +
  "cache[name]=module;modules[name](load,module,module.exports);}return cache[name].exports;}" +
  "window.deckBatchExperiment = {...load('bulkDeckGrouping'),...load('bulkDeckImage'),...load('bulkDeckProfile')};})();";
fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, "experiment.js"), bundle);
fs.writeFileSync(path.join(destination, "index.html"),
  '<!doctype html><meta charset="utf-8"><title>編成画像のオフライン検証</title><input type="file" multiple><script src="experiment.js"></script>');
