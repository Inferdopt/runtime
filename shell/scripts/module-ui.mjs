import { readFileSync, writeFileSync } from "node:fs";
import { createChecker } from "./module-ui-build.mjs";

// A module's own screens checked and built once (docs/SCREENS.md, module-ui-build.mjs). Core runs it
// (module_platform/screens.py) on a copy of the module's `ui/` in a folder whose `node_modules` is the shell's, so
// every tool finds the shell's packages and nothing else.
//
// Input: a JSON file (argv[2]) {folder, components: [name], packages: [name], typecheck, out (a path or null),
// maxBytes}. Output on stdout: {problems: [sentence], bytes}.

const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
const { problems, bytes, code } = await createChecker()(input);
if (code !== null && input.out) writeFileSync(input.out, code);
process.stdout.write(JSON.stringify({ problems, bytes }));
