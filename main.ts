// Sandbox entrypoint for predicted-options-all-week-01 (Node 22, offline).
// The live bot runs on the entrant's own machine (node/bot.mjs); the grader
// only needs the bind receipt, so this copies PREDICTED.json to the output
// directory byte-for-byte. Deterministic: same input, same output, always.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
mkdirSync(outDir, { recursive: true });
copyFileSync(join(here, 'PREDICTED.json'), join(outDir, 'PREDICTED.json'));
console.log('PREDICTED.json copied to', join(outDir, 'PREDICTED.json'));
