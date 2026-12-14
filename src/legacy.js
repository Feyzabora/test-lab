// Names of the terminal QA pipeline the older views read (attach-to-an-existing-loop mode). They come from
// legacy-local.json, which stays in the repository for local use and is left out of built applications; a built
// application uses the generic name below and finds no such pipeline unless one is set up under it.
const fs = require('node:fs');
const path = require('node:path');

let local = {};
try { local = JSON.parse(fs.readFileSync(path.join(__dirname, 'legacy-local.json'), 'utf8')); } catch { /* not in built applications */ }
const NAME = /^[a-z0-9-]{2,40}$/.test(process.env.TEST_LAB_PIPELINE_NAME ?? '') ? process.env.TEST_LAB_PIPELINE_NAME : (local.name ?? 'qa-pipeline');
const PREFIX = NAME.toUpperCase().replace(/-/g, '_');

// Whether this computer has such a pipeline at all: the local names file, a name given in the environment, or its settings file.
const present = !!local.name || !!process.env.TEST_LAB_PIPELINE_NAME || fs.existsSync(path.join(require('node:os').homedir(), '.config', NAME, 'env'));

module.exports = {
  NAME, PREFIX, present,
  envKey: (k) => `${PREFIX}_${k}`, // e.g. <PREFIX>_WORKSPACE
  scriptPattern: new RegExp(`${NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.mjs\\s+(watch|next)`),
};
