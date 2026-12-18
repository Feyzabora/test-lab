#!/usr/bin/env node
// A stand-in for `lets-code message` in the window checks: logs each message, one JSON line { argv }, to
// TEST_LAB_LETS_CODE_LOG and says it was delivered. It reaches no session.
'use strict';
const fs = require('node:fs');
const argv = process.argv.slice(2);
if (argv[0] !== 'message') process.exit(2);
fs.appendFileSync(process.env.TEST_LAB_LETS_CODE_LOG, `${JSON.stringify({ argv })}\n`);
process.stdout.write(`delivered to ${argv[1]}\n`);
