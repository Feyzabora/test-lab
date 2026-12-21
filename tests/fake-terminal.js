#!/usr/bin/env node
// Stand-in for a terminal window (the console's "Open in its own window"): records what it was asked to run, opens nothing.
require('node:fs').appendFileSync(process.env.TEST_LAB_TERMINAL_LOG, `${JSON.stringify(process.argv.slice(2))}\n`);
