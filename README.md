<p align="center"><img src="build/icon.png" alt="Test Lab" width="128" height="128"></p>

# Test Lab

**Jira in. Tested tickets with evidence out. You approve what is posted.**

![Version 0.1.2](https://img.shields.io/badge/version-0.1.2-e08a5b)
![macOS: drag to Applications](https://img.shields.io/badge/macOS-drag%20to%20Applications-4d5661)
![npx @civitas-cerebrum/test-lab](https://img.shields.io/badge/npx-%40civitas--cerebrum%2Ftest--lab-cb3837)
![Windows and Linux: npx or build from source](https://img.shields.io/badge/Windows%20%7C%20Linux-npx%20or%20source-4d5661)
![Electron 45](https://img.shields.io/badge/Electron-45-47848f)
![Jira Cloud](https://img.shields.io/badge/Jira-Cloud-2684ff)
![Powered by Claude and Achilles](https://img.shields.io/badge/powered%20by-Claude%20%2B%20Achilles-cc785c)

Test Lab is a desktop app for autonomous, agentic QA. It picks up the tickets your team marks ready for testing, has Claude drive the [Achilles](https://github.com/civitas-cerebrum/achilles) testing method against your application, and hands you a verdict with test scenarios, screenshots, videos and a drafted Jira comment. Nothing reaches Jira until you approve it, unless you turn on a permission for it.

**Website:** https://civitas-cerebrum.github.io/test-lab/ · **Download:** [Releases](https://github.com/civitas-cerebrum/test-lab/releases) (macOS `.dmg`) · **Or:** `npx @civitas-cerebrum/test-lab`

![The projects board: SHOP-101 passed and its drafted comment, attachment and status move wait for approval](site/img/board-draft.webp)

*The projects board with a demo project and fictional data.*

```text
SHOP-101  Checkout with a saved card                      ready for approval
          TEST LAB   Started the run with the ticket, environments and accounts.
          AGENT      Handing SHOP-101 to the Achilles orchestrator.
          ASKS YOU   May it run: npx playwright test checkout?          [allow]
          HAND-BACK  Achilles hand-back: DONE
          VERDICT    pass · 1 attachment · move to "Tested"
          WAITING    approve and send to SHOP-101
```

*An illustration of a run's activity; real runs vary.*

## Contents

- [What it is](#what-it-is)
- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Onboarding: the workflow builder](#onboarding-the-workflow-builder)
- [The board](#the-board)
- [Safety](#safety)
- [Attach to an existing QA loop](#attach-to-an-existing-qa-loop)
- [Notifications](#notifications)
- [Configuration](#configuration)
- [Development](#development)
- [License](#license)

## What it is

Two things in one window:

- **Projects (the product mode).** Press `p` (or **◆ projects**). This part needs nothing else installed: it brings its own agent engine and the Achilles testing method, talks to Jira itself, and keeps its own state. It watches a Jira project, runs one ticket at a time through Claude and Achilles, and holds everything it wants to post behind your approval. On a computer with no project yet, it opens by itself.
- **The loop views.** A ticket list with lanes, a ticket detail with scenarios, evidence, bugs, documents and posts, and a QA loop panel. They were built to follow an existing QA loop that runs in a Claude Code terminal and show what is in progress, queued and done. With no loop attached they read the active project's folder, so a ticket whose run left files under `.achilles/` or `docs/evidence/` can be opened here; the board's "scenarios and evidence" button does that.

Runs go through Claude Code on your computer (your Claude Code sign-in) or an Anthropic API key.

## Features

| | |
|---|---|
| **Watches Jira** | Polls the pickup query for every stage every 2 to 120 minutes and queues what is ready. "Turn the loop on" runs tickets one at a time; otherwise nothing runs until you press run. |
| **Tests like a QA team** | Each ticket goes to the Achilles orchestrator, which dispatches an inspector, an author, a reviewer and, per suspected defect, an independent reproducer. Tests land in your repository as plain Playwright. |
| **Evidence for every verdict** | Scenarios, step results from the Playwright trace, screenshots, videos and reports per ticket, in a built-in viewer, attachable to the Jira comment. |
| **One approval for everything** | The comment, the defects, the attachments, the status move and an optional pull-request comment wait in one draft you can edit. What you approve is exactly what is sent. |
| **Learns your workflow** | Setup reads your Jira project and repository and proposes statuses, issue types, stages, defect style and test data rules. You correct what is wrong. |
| **Stages** | Test planning, pre-merge testing on a pull-request preview or locally, the main test, confirming fixes, sign-off. Each stage has its own pickup, moves and permissions and carries what earlier stages found. |
| **Secrets stay local** | Passwords, tokens and secret properties live in the OS keychain, reach a run as environment variables, and are masked as `••••••` in everything Test Lab stores, shows or posts. |
| **Achilles stays current** | A newer Achilles is downloaded at launch, checked against the npm registry's checksum, and used for the next run. |
| **Conveniences** | ACTION NEEDED badges, JQL pickup query tested in place, saved filters as board tabs, custom properties for integrations, desktop notifications, keyboard shortcuts, a spending limit per ticket. |

## How it works

```text
 Jira ticket          Stage                 Claude Code + Achilles          Evidence                You
 ───────────          ─────                 ──────────────────────          ────────                ───
 status matches  ──▶  plan, pre-merge,  ──▶  delegate_qa → orchestrator  ──▶  verdict, comment,  ──▶  approve: Test Lab
 a stage's query      test, confirm,         inspector · author ·            defects in your         posts the comment,
 (never-touch and     sign-off; brief        reviewer · reproducer           format, screenshots,    files defects,
 skip label out)      with envs, accounts,   writes and runs Playwright      videos, reports         attaches evidence,
                      test data, history                                                             moves the ticket
```

1. **Pickup.** Every stage polls Jira with its own query. The main stage's query is built from the workflow you confirmed, or is your own JQL. Never-touch statuses and the skip label are excluded from every query.
2. **Brief.** The run gets the ticket, the stage's purpose (plan, pre-merge, test, confirm fixes, sign off, or your own instructions), the environments, test accounts by environment variable name, integration properties by name and description, earlier stages' verdicts and defects, and how your team works.
3. **Testing.** Claude calls the Achilles orchestrator once through `delegate_qa`, answers its questions from the brief or asks you, and writes a verdict file: pass, fail or blocked, a summary, the comment, defects and the evidence worth attaching.
4. **Draft.** Test Lab masks secrets, checks the comment against your rules, vets attachments, and fingerprints everything one approval would send.
5. **Post.** After you approve (or at once, for each action you turned on under Permissions) Test Lab re-reads the ticket, checks the never-touch rules again, and posts. Only Test Lab writes to Jira or GitHub.

## Quick start

You need a Jira Cloud site with an API token, Node.js, npm and git, and Claude Code 2.1.326 or newer signed in (or an Anthropic API key).

**Download** `Test-Lab-<version>-arm64.dmg` (macOS, Apple silicon) from [Releases](https://github.com/civitas-cerebrum/test-lab/releases), open it and drag **Test Lab** onto **Applications**. The app is not signed with an Apple Developer ID, so the first launch needs one extra step: right-click Test Lab in Applications and choose **Open**, or allow it under System Settings → Privacy & Security.

**Or run it with npx** (macOS, Windows or Linux, with Node.js 20 or newer). The first run downloads Electron:

```bash
npx @civitas-cerebrum/test-lab
```

To keep a `test-lab` command around: `npm install -g @civitas-cerebrum/test-lab`, then `test-lab`.

**Or build from source** (any platform):

```bash
git clone https://github.com/civitas-cerebrum/test-lab.git
cd test-lab
npm install
npm start
```

The workflow builder opens by itself. Run one ticket from the board, read the draft, approve it, then turn the loop on.

## Onboarding: the workflow builder

Seven short steps:

1. **Welcome** says what leaves the computer (see [Safety](#safety)).
2. **Claude.** Runs are driven by Claude Code. By default Test Lab uses **the Claude Code installed on this computer and its sign-in**, shared with your other Claude Code sessions (a QA loop running in a terminal included). The step shows the version and whether it is signed in; if not, run `claude auth login` in a terminal and press "check again". Test Lab never shows a sign-in of its own and never sees the account's e-mail. Alternatively choose **an API key**: Test Lab then uses the Claude Code runtime it ships with and the key, billed to the key's Claude Console organization. In Claude Code mode any `ANTHROPIC_API_KEY` in the environment is removed from runs, so the Claude Code sign-in is used, not the key.
3. **Jira**: site, e-mail and API token. Test Lab signs in and lists your projects.
4. **Workflow.** Test Lab reads the project's statuses (grouped by Jira's own category), issue types, people and recent tickets and proposes where tickets wait for a tester, which types to test, where a pass and a fail should move the ticket, and who is a tester or a developer. You correct what is wrong.
   - **Pickup query**: the Jira query (JQL) built from those choices is shown. "Write my own" turns it into a text box, "test the query" shows how many tickets match.
   - **Saved filters**: extra named queries that appear as tabs on the board. Their tickets are never picked up by themselves; you add them to the queue with "+ queue".
   - Both can also be edited, tested and saved in place under **Settings → Jira queries**.
5. **Application**: the project folder. Test Lab reads it for test tools, environment URLs and account variable names (never values), checks that Node.js, npm and git are present, and lets you name environments, test accounts and **custom properties** (platform API keys, hosts, tenant ids: each becomes an environment variable for every run and everything it starts; secret ones are kept in the keychain and the agent is told only their names and your descriptions), the model, a spending limit per ticket and whether the agent asks before running commands.
6. **How you work.** Your team's conventions, proposed from what Test Lab read in Jira and the repository. The run is told all of it, and Test Lab itself enforces what it posts and moves.
   - **Stages**: the main test plus any of test planning, pre-merge testing, confirming fixes and sign-off (or a custom stage with your own instructions). Each picks up its own statuses, has its own pass and fail moves and environment, and may send a comment, defects, the status move and a pull-request comment, each switchable.
   - **Pre-merge**: on a preview environment per pull request (an address pattern with `{number}` or `{branch}`), or on this computer from the code repositories, checked out in a new git worktree that never switches, resets or changes your own checkouts.
   - **Defects**: in the ticket comment, as a sub-task of the ticket (for example "Rework"), or as their own issue linked to the ticket, with labels, a format template, and evidence attached.
   - **Ticket moves**: statuses Test Lab never picks up, comments on or moves into, and a skip label that keeps any ticket out.
   - **Test data**: use what exists, create and clean up, create with a prefix and keep, or seed with the team's command.
   - **Credentials**: the test accounts from the Application step (keychain), the repository's own env files per environment, or somewhere you describe.
   - **Comments**: a word limit, a house style and an optional closing line. A draft over the limit, with a local file path, or mentioning a tool or AI (without a closing line that does) is flagged before you approve it, and never posted without you.
   - **Pull-request comments**: pre-merge stages may comment on the GitHub pull request Jira links to the ticket, with a GitHub token kept in the keychain.
7. **Review** states in a few sentences what will happen.

### Let the coordinator set this up

At the end of the setup (also when you run it again, and in Settings → Coordinator) you can have the computer prepared for the QA loop. It is offered only while the coordinator is used, and off unless you turn it on.

1. **Check.** Test Lab looks, and changes nothing: Claude Code and its sign-in, the Achilles plugin, the project's dependencies and Playwright browsers, the lets-code hook that brings messages to the coordinator, adb, Appium and a phone when the project tests an app, the names in `.env.example` that `.env` does not set, the exchange folder, and whether Claude Code trusts the coordinator's folder.
2. **One list.** What is ready, what Test Lab would do (the exact command, where, and what it changes outside the project), and what only you can do. Untick what you do not want. Your approval counts for exactly that list; when something on it changes, you are asked again.
3. **The steps**, one by one. A failure stops them with the reason; "try again" goes on from there, also after a restart. Claude Code's settings files are copied to `guided-setup-backups` in Test Lab's data folder before a step changes them.
4. **A small trial.** The coordinator answers a message, the test runner starts and lists its tests, the phone answers. It writes nothing to Jira and runs no test.
5. **Ready**, or what is left for you.

Test Lab runs the steps itself, from a fixed list (`src/guided/commands.js`): the lockfile's install (`npm ci`, `yarn install --frozen-lockfile` or `--immutable`, `pnpm install --frozen-lockfile`), `playwright install <browser>`, `claude plugin` for Achilles, and `lets-code claude-hook install`. The coordinator reads the project's setup notes and explains a failure; a command it suggests that is not on the list is shown for you to run. Test Lab never uses sudo, signs in for you, asks for a secret, or changes permissions or trust; `.env` values are blanked from what is shown and kept.

A command a crash left running (an install that hangs, say) is ended before the setup goes on: only when its process number and the moment it began are the ones Test Lab wrote down, otherwise it says so and waits. When the coordinator comes up after the result was shown, the result follows by itself; nothing is tried again without a click.

## The board

The board lists tickets by state: needs you, ready for approval, running, queued, did not finish, posted. A ticket waiting for an answer or an approval shows a blinking sign and an **ACTION NEEDED** badge. For the chosen ticket you see the agent's activity live, answer its questions, allow or refuse a command, send it a message, stop it, and read the draft. **Approve and send** sends exactly what is in the draft (your edits included); until then nothing reaches Jira. "Turn the loop on" makes Test Lab check Jira on its own and run tickets one at a time. Saved filters appear as tabs.

The projects header shows the Achilles version in use and an **auto-update** switch.

**Achilles updates itself.** Each launch asks the npm registry for the latest `@civitas-cerebrum/achilles`. A newer release is downloaded, checked against the registry's checksum and used for the next run; a run in flight keeps the copy it started with. A release that needs other libraries than this Test Lab carries is not adopted (the header says a Test Lab update is needed). On any failure the copy that shipped with the app is used.

## Safety

**What leaves the computer**

| To | What |
|---|---|
| Claude (through Claude Code: your sign-in, or your API key) | Ticket text, what the agent reads while testing (files, pages, command output) and its own notes. With an API key, billed to the key's organization. If a command prints a secret, that output is sent too: the agent is told not to print them, and Test Lab masks known secrets in what it stores, shows and posts, but cannot recall what was already sent. |
| Your Jira site | Reads of the project and tickets. After approval (or at once, for each action you turned on under Permissions): one comment, the defects filed the team's way, evidence attachments and one status move per ticket. |
| GitHub | Only when a stage may comment on pull requests and a GitHub token is saved: one comment per draft, approved by you or sent under the pull-request permission, on the pull request Jira links to the ticket. |
| registry.npmjs.org | At launch, one request for the latest Achilles version, and its download when newer. No project data. Switch off with "auto-update" in the projects header. |

**Permissions.** Four switches per project, all off unless you turn them on in the setup or in **Settings → Permissions**: create bug tickets, post comments on tickets, move tickets, comment on pull requests. The setup asks for the coordinator's switches in the same place (post the comments it asks for, make the moves it asks for, also to the Done statuses you pick), all off as well. When a run ends, Test Lab sends what is switched on and leaves the rest in the approval box, which lists what is already done. Bugs go first, because the comment names their keys: while a bug waits for you, the comment, the move and the pull-request comment wait too, and the move also waits for a waiting comment. A switch counts for what is drafted after you turned it on, never for what already waits, and a draft its checks flag always waits. On its own Test Lab files only a bug, found by a run or proposed, that was confirmed independently in the ticket's own last run in Test Lab (Achilles's record, found by the bug's defect id, says "bug", is about this bug and its evidence exists), whose text passes the checks (steps to reproduce, no local path, no file that does not go along, no mention of a tool or AI), and that Jira has no near-identical open issue for, nor one like it on this ticket; any other bug waits, with the reason on its row: one without a defect id (a run is asked once for those it left out, and from that answer only the missing ids are taken: if anything else in it is different, the first verdict stands and the draft waits, saying what differed; bugs from other tools have none), a second bug naming the same defect id, one that any run or stage of the ticket, or the coordinator, already filed (found by its defect id; for a bug filed without one, by what the defect's record says, whatever its title), one whose record contradicts its own verdict (it calls the bug unconfirmed, or the cause may be the account, the data or the environment and nothing shows that this was tried or ruled out; how often it was seen does not settle that; a record that says so in fields, `failing-party` and `other-causes`, is read by those first), one whose check reached no verdict (the row says what it still needs), one without a video (`not-captured` or `skipped`, with the record's reason), and every bug past the first 20 of a draft. This holds for the bugs of a passing or blocked run too. Right before anything goes on its own, Test Lab looks up the ticket's pull request (reading only, ten seconds at most) and compares what it changes now with what it changed at the tested commit. A rebase, a merge from the main branch, or a difference in the pull request's own tests only does not count, and one merged with the tested change goes out, with a line on the draft that says so. If the change is another one, if the pull request was closed without a merge, or if its last commit moved and the two cannot be compared, the whole draft waits and names both commits. If there is no pull request, no commit named by the run or no answer, nothing is held, and the draft says it was not checked. github.com is asked with the GitHub token you saved, any other GitHub through your own `gh` sign-in, if you have one. A waiting bug holds the comment, and so does a comment that names evidence which is not attached. You can still approve each by hand. A switch does not add to what a stage posts, and the never-touch statuses, the skip label and the allowed moves still apply. Only you turn a switch on: nothing an agent, a ticket or the coordinator writes to Test Lab is read as one, sessions may not edit Test Lab's own files, and the setting is sealed in the keychain-backed vault, so a change made to the project file alone counts as off. A project that posted automatically before this version starts with all four off like any other, and one notice says so. Where the team reports bugs in the ticket comment (How you work → "In the ticket comment"), the bugs a run finds are not filed as tickets even with the bug switch on; Settings says so beside the switch and offers **file them as tickets**, which changes the practice for that project from the next run on.

**Coordinator requests.** A request file can be written by any program running as you, so Test Lab treats it as data: it cannot approve itself, change a switch or name another project. To go out without a click it also has to carry a proof: a random value Test Lab gives the coordinator in its start prompt and nobody else (no file, setting, environment variable or run prompt has it; Test Lab keeps only its hash). A request without it waits for your click, whatever is switched on. Project runs, their experts and the ticket assistant are refused when they read, write or name the exchange folder or the coordinator's transcript. **What remains possible:** a run and every other program you start have your rights on this computer. One that looks for the proof (in the process list, in the coordinator's transcript under `~/.claude`, or in a request file in the seconds before Test Lab takes it), or a script that hides the folder's name from the check, can still write a request that counts as the coordinator's. With a switch on, that request is sent within the checks: the ticket is one Test Lab has, the status is the one the request states, Jira offers the move, nothing never-touch is involved, the comment passes the team's checks and a secrets scan, and evidence is inside the project and marked as reviewed (`<file>.reviewed.json` with the file's SHA-256). The review mark is a file too: it shows the evidence was not changed since, not who looked at it. The secrets scan reads the text and text files, never pictures, videos or archives. Leave the switches off to see every request first: then nothing goes out without your click, whoever wrote it. A coordinator that was running before Test Lab was updated has no proof until you restart it in the console, and one started outside Test Lab never has. Each one is kept on its ticket with its text, time and whether you approved it.
Another switch, also off, lets Test Lab answer three fixed **routine questions** of a run while auto-run is on, each with its safe option: wait ten more minutes, go on with the other scenarios while one is blocked (that one is reported as not tested), leave out an extra check nobody asked for (that is written down). A run asks one by copying it word for word. What such an answer leaves open must be named in the verdict: Test Lab puts it in the comment as **Not tested**, and the draft waits for you when the verdict leaves it out, or is a pass with a scenario of the ticket not tested. Every other question waits for you, whatever it says, and so does every permission prompt. The answers are shown on the ticket. While auto-run is on, a run is also asked to decide small, reversible things itself; what it decided is listed on the ticket. What is yours to decide it lists with its verdict (**For you to decide**) instead of asking, and a pass or a blocked verdict with such a point waits for you. It always names what it did not test: a verdict that does not say is asked for it once, and then waits for you.

One more switch, off as well and never turned on by an update, lets runs use **the project's own rules and safety checks**: its `CLAUDE.md`, as rules below Test Lab's own, and the check scripts its `.claude/settings.json` names to run before a tool is used (`PreToolUse` command hooks). Test Lab runs those scripts itself, on your computer and with your rights, so turn it on only for a project you trust; it shows what would run first. A check can only refuse; whatever else it answers is ignored. Test Lab hands the scripts no password or token, but like any program you start they can read your files, the project's `.env` too. They run in a private folder: the scripts, the installed packages they load and the programs they use are copied when you turn the switch on, and the rest of the project is shown to them as plain data, so nothing a run writes can take their place. What a check starts or loads from the project is found by following its scripts and by trying them out, and is copied too; a check that still uses a project file you did not approve gives no answer, and the file is named. A check has the time its own settings give it, once. One that fails, takes too long or says it skipped itself stops the command it was asked about, while a file edit goes on, the ticket says so, and nothing of that run is posted by itself until the file has passed the check. That holds for what was written, wherever it is moved or copied in the project; when the file is gone or written anew, every file changed since has to pass. When the project's own scripts change, runs go on with the approved copy, the ticket says so, and Test Lab asks you once and shows what changed; a state you approved before, such as another branch, asks nothing. Runs wait only when the approved copy cannot be used. The ticket shows which rules a run had and what was refused. When the switch is off, runs see neither the project's `CLAUDE.md` nor its checks. An older Test Lab that does not know this switch can turn it off; coming back from it, you are told once. Nothing else of the project's Claude Code settings is loaded, and checks cannot run on Windows yet.

Every verdict also lists what the run was given: each acceptance criterion Test Lab reads in the ticket's description (it numbers them and gives the run the numbers) and each scenario of the ticket's specs, with tested or not, the result and the files that show it. With auto-run on or off, a **pass** waits for you when one of them is missing or not tested, has no evidence from this run, or when the run's own records (the scenarios' results, the sign-off) say otherwise. A missing list is asked for once. Only "pass" counts as a passed result, not "pass, apart from …". Extra checks nobody asked for never hold a pass. The comment's **Tested** and **Not tested** are made from this list, so they cannot differ from it; a run is told to put every gap in the list, but Test Lab does not compare the rest of its words with it. Criteria are read under Acceptance criteria and Requirements (as a heading, in bold or as the title of an expand panel, with or without an emoji), from lines such as "AC1: …", from given/when/then, and as bullets, tables or check boxes; a Definition of done, or check boxes without a heading, only when there is nothing else. Where Test Lab can read none, the run first writes down what it takes from the ticket as its requirements. That list is shown on the ticket, the draft says **Requirements taken from the text by the run**, and a pass waits only when something on it is open, or when the run did not write it. Criteria in other Jira fields or only on the parent ticket are not read by Test Lab: the run is asked to list those itself.

**Auto-run keeps going.** With auto-run on, a run that is stopped by something that passes (its phone is in use or not connected, no network, Test Lab was closed) goes back in the queue with the reason and continues its own session when that is over, each further try a little later; after three failures you are told once, after eight it stops trying and says so. When Claude's usage limit is reached, the whole queue waits until it resets (no ticket fails), you are told once, and it goes on by itself; a limit that keeps coming back is asked about less and less (up to every half hour), and an API key's own limit (429) is handled the same way. A run that is set aside has no verdict yet, whatever it had already written down: nothing is posted until it has finished. A question that waits for you is set aside so other tickets run and its phone is free, and the run continues with your answer. That holds after a restart of Test Lab too: the question stays on its ticket, and the run waits for it. A run you stop or pause after it wrote its verdict leaves a draft that waits for you. With auto-run off, nothing starts by itself. Where auto-run is the coordinator's session, its switch counts the same way: that session picks the tickets, and only a run you started in Test Lab yourself continues here.

**The approval gate.** Everything one approval sends (the comment, the defects, the attachments, the status move and the pull-request comment) is fingerprinted together. Approving checks the fingerprint: if the draft changed after you read it, nothing is posted. The draft is claimed in one step, so a second approval finds it taken and posts nothing. Right before posting Test Lab re-reads the ticket: if it is now in a never-touch status or carries the skip label, nothing is posted. A move is made only if it is one the stage may make. Attachments must be evidence files inside the project or the run's folder (at most ten, 25 MB each).

**Secrets.** Passwords, secret properties, the Jira token, the GitHub token and the Claude key are encrypted with the operating system's keychain and never shown again. They reach a run as environment variables, not in the prompt; any of them appearing in the agent's output is replaced with `••••••` before it is written to the run log, shown in the window or put in a draft. What would go out is checked once more for secrets Test Lab does not know: comments, bugs (a run's and proposed ones), pull-request comments, and attached text files (.log, .json, .txt, .html, and .har, .md, .csv, .xml should they ever go along). It looks for a value next to a key whose name says password, secret, token, key, auth, cookie, session or PIN (as `KEY=value`, JSON, YAML, a header, a URL query or a command-line flag, or on the line after it, in a filled-in form field or a table), for a user name with its password (`login a / …`), for known token shapes and private keys, for a card number with its code, and for the secret values of the project's own env files (`.env*` and `NAME.env`, in nested folders too), also in capitals, URL-encoded, in base64 or hex, escaped for Markdown or a page, or with spaces or line breaks inside it (unless it then reads as plain words and numbers, such as "iPhone 15 Pro"); those files are read for the check and kept nowhere. A value that is an ordinary word is not looked for. An env file that cannot be read, or an attachment that is too long to look through in two seconds, makes the draft wait. What has one waits for you, whatever is switched on, with the key's name and never the value. **Not read: images, videos, PDFs and archives such as a zipped trace or a compressed file named .log**; nor are values written backwards or encoded another way, card numbers alone, email addresses and values that stand alone without a key's name.

**Publish refusal.** Commands that publish (git push in any spelling Test Lab recognises, GitHub CLI pull requests, issues, releases and API calls, package publishing, direct writes to Jira) are refused in both supervised and autonomous mode. Reading a pull request with the GitHub CLI is allowed, since that is how a pre-merge stage finds the change. This is a pattern check on the command line, not a sandbox: a determined script could still reach the network, so run Test Lab with credentials that cannot push to protected branches.

## Attach to an existing QA loop

The list, lanes, ticket detail and QA loop panel also read an existing QA loop run from a Claude Code terminal. Here Test Lab never writes under `.achilles/` and never posts to Jira or GitHub itself: posting stays the loop's job. It does two things beyond reading the loop's files:

- **Ticket titles from Jira.** When Jira answers, Test Lab reads each ticket's title, status and parent with your own Atlassian token (GET requests only, to the site named in the plugin's `pipeline.json`) and remembers them in its own app-data folder. When Jira does not answer, or no token is set, nothing changes: titles come from the files on disk.
- **Settings.** The Settings screen writes only the values you type, into the files the workflow already reads.

### Where the data comes from

Test Lab reads the checkout the loop tests from. It finds it in this order:

1. `TEST_LAB_WORKSPACE`
2. `workspace` in `~/.config/test-lab/config.json`
3. `<PIPELINE>_WORKSPACE` (environment, then `~/.config/<pipeline>/env`; the pipeline's name comes from `~/.config/test-lab/legacy-local.json` (`{ "name": "..." }`) or `TEST_LAB_PIPELINE_NAME`; a pipeline's own Settings groups can sit beside it in `~/.config/test-lab/legacy-groups.js`, outside the project)
4. With no loop attached, the active project's folder.

Sibling folders of the workspace that hold `.achilles/` or `docs/evidence/` are read too, because runs keep evidence in other checkouts. Add more with `"roots": ["/path", ...]` in the config file.

| Shown | Read from |
| --- | --- |
| In progress | `.achilles/pipeline/current.json`, joined to its run in `.achilles/runs/qa-*/progress.json` |
| Upcoming | unread lines of `pipeline/inbox.jsonl` (after `cursor.json`), statuses from `watch.json` |
| Done | `pipeline/tickets/<KEY>.json` stages, `moves.md`, and runs no stage names (lane "Ad hoc") |
| Scenarios | `tests/e2e/*<key>*.spec.ts` (header table and test titles), `result.json` in evidence bundles, `adversarial-verification/<KEY>.json` criteria |
| Evidence | `docs/evidence/<KEY>/`, `tests/e2e/evidence/`, the ticket's run folders |
| Bugs | `defect-confirmations/<KEY>/*.json`, plus the Rework a ticket's `writes` name and its `fixed` list |

Lanes are the pipeline's stages: 0 Pre-work, 1 Draft PR, 3-pr Fix on PR, 2 Trunk, 3-trunk Rework on trunk, 4 Sign-off. The lane of an upcoming item is a prediction from local files (marked `?`); the loop itself decides with live Jira and GitHub. Without Jira, ticket titles appear only when a run or brief on disk quotes them.

**Scenario steps.** Opening a scenario shows the steps of its latest run, read from the Playwright trace kept in the evidence bundle: all green checks, or the step it failed at with the error. Runs without a trace show the reported error only.

**Evidence count.** The evidence tab counts curated evidence: `docs/evidence`, `tests/e2e/evidence` bundles and each run's `evidence/` folder. Trace frames, mutation-test output and scratch files inside run folders are hidden until you press "include run working files".

### The QA loop panel

`✦ chat` (or `c`) opens the loop panel. It has the tickets in flight on top and three tabs: assistant, activity and console. Its width, in-flight area and banner can be resized by dragging (remembered; double-click resets).

**In flight** is read from disk, with no model involved: the coordinator session and what it says it is doing, and for every ticket in progress the workflow, the stage in hand, the plan with a mark per stage, the expert it is delegated to (inspector, author, reviewer, reproducer, doc-writer) with its task, and what the orchestrator will do next. The plan is the orchestrator's own free text (`resume.json`); a stage is tied to a verify-change step when its name starts with the step id (`7a`, `8b/8c`). Otherwise Test Lab shows the closest step with a `≈`, as a reading of the name.

**The assistant** answers questions about the loop and helps a newcomer set up. It is a separate headless Claude Code session (`claude -p`) started with no tools, no MCP servers and no project settings, in an empty folder of its own. It gets a summary of what the window shows with each question and nothing else: it cannot read files, run anything, post to Jira or touch the loop, and it is told never to ask for secrets (it points to the Settings field instead). It uses your Claude Code sign-in, so each question is a request to Claude.

**Send as a note** hands what you typed to the running coordinator session through `lets-code message`, after a confirmation. The session receives it as information at its next step, not as an instruction: it may act on it and it may not answer. To instruct the loop or answer it, use the console.

**Running the loop without a terminal.**

| In the terminal | In Test Lab |
|---|---|
| Reading what the coordinator says and does | **activity** tab: the coordinator's conversation, and each expert's, read from the session transcript and kept up to date. "show commands" adds every command and its output. |
| Telling it what to do, answering its questions, saying yes to a held draft | **console** tab: the session's own terminal (`claude attach <id>`) inside the window. What you type there reaches the loop as you, exactly as in a terminal. |
| Noticing it stopped or is waiting | The status pill in the header, a banner in the panel, an ACTION NEEDED badge on the row, and a desktop notification when the loop goes down or starts waiting for you. |
| Starting, stopping, restarting | Buttons in the panel header, each behind a confirmation that shows the command. |

**The persistent coordinator (on by default).** Test Lab keeps one coordinator session running, so the console always has someone to work with, even when there is no ticket to test. At launch and on every 20-second check, if none is running, it continues the remembered coordinator with its conversation, and starts a new one only on a machine that has none. It acts only when two checks in a row agree, so a coordinator that is restarting, or Test Lab starting up again, is not mistaken for a missing one. The coordinator is a separate Claude Code background session: it keeps running when Test Lab quits or restarts, and Test Lab finds it again.

- **It is your own Claude Code.** It starts as `claude` on your account, so your user settings, `CLAUDE.md` files, memory, hooks and plugins apply. It runs in the folder that holds your projects: the highest folder below your home folder that has Claude Code memory or a `CLAUDE.md` and contains the checkout and every project's folder (else the folder they share). That way your project memory applies, and each project's own `CLAUDE.md` and skills apply when it works in that project. Project folders outside it are passed with `--add-dir`. To pin a folder, set `"folder"` in `coordinator-settings.json`; it is used only if it contains every project. Its instructions are in one place, `src/coordinator.js`.
- **Where it exchanges files with Test Lab.** The requests you send the coordinator, the status files it writes back, the bugs it proposes and the tickets each side holds live in `<the coordinator's folder>/.testlab/coordination/`, inside the folder it runs in, so it needs no `--add-dir`. The folder is created when first needed; in a git checkout it is excluded locally (`.git/info/exclude`, never a tracked `.gitignore`). Files from the old place (`coordination/` in Test Lab's data folder) are moved there once.
- **Claude Code must trust that folder.** Test Lab reads trust the way Claude Code does: a folder inside a git checkout counts only by the checkout root's own entry (a trusted folder above the checkout does not count), a plain folder by its own entry or one above it, and the home folder never. When it already trusts it, the coordinator starts with no question. When it does not, Test Lab asks in its own dialog (from the setup's Review step, the header line, Projects or the console): the folder, what trusting means (Claude Code sessions may read and act on files in it), Allow and Not now. On Allow, and only for that folder, Test Lab records your OK in Claude Code's settings as its trust prompt would: it keeps a copy of `~/.claude.json` in `claude-config-backups/` in Test Lab's data folder, sets only `projects[<folder>].hasTrustDialogAccepted`, writes the file atomically, reads it back, and starts over once from a fresh read if the file changed meanwhile. Settings it cannot read safely are left alone, with the reason shown. Not now changes nothing and keeps the ask in view. Both answers are kept with time and folder in `coordinator-settings.json` (`trustAllowed`, `trustNotNow`). Test Lab never records trust by itself and never for another folder. Before every start it checks the folder is trusted and does not try a start that would be refused. Claude Code has the last word: when it refuses a start as not trusted, Test Lab asks the same question for the folder it named (one the start needs) and does not retry by itself; Allow and "try again" are one real attempt each.
- **When a start fails, it says why.** The console and the pill show Claude Code's reason in plain words with the next step (sign in, install, trust a folder), and "try again" starts it at once instead of waiting.
- **Ready** (the default): the coordinator picks up no Jira ticket by itself and waits for you in the console. There you can do with it what you do in a Claude Code terminal:
  - delegate to subagents, including a developer and a separate live tester for changes to Achilles or Test Lab;
  - run or target web and device tests through the project's own scripts, on the pull request's build;
  - check and re-caption evidence videos;
  - discuss failures and defects;
  - improve the project's workflow conventions (its `CLAUDE.md`, skills and conventions documents) through the project's own change process (for example payment-regression's `factory-change`);
  - open pull requests only after a live test, and never merge one;
  - install a tested Test Lab update only when you say go, and never restart Test Lab while one of its project runs is in progress.

  It never writes to Jira or GitHub itself. For a comment or a status move it writes a request to `coordination/jira-requests/`; Test Lab checks it and sends it with its own client after one click on the ticket, or without one where **Settings → Permissions → When the coordinator asks** allows it (all off by default). One request is one file with a comment, a move, or both: the comment goes first, and the ticket moves only once it is posted. A move asked for on its own waits a few seconds, and for you while a comment asked for on that ticket is not posted. A move to a Done status always comes with its comment, needs **May also move to Done** and the statuses you pick there (only "Done" is picked for you); that lifts never-touch for those statuses and for the coordinator's requests alone, never for project runs. It is refused while the ticket's own run goes on or is set aside to go on later, or its draft waits for you. The ticket may be any of the project's Jira project: one Test Lab does not have is looked up and keeps its record, but is not queued. Each request has its own id and time, works once, is not taken when older than a day or when the ticket's status changed since, and its file is named after its ticket. The files that go are the very bytes that were checked; one that changed before anything was sent makes the request wait. When Jira gave no answer to a comment or a move, your next click first looks for it on the ticket for up to 45 seconds, and sends it only when it did not arrive. At most 10 files go with a comment and at most 20 requests an hour go out without a click; the rest waits. A refused request is shown on its ticket. It proposes bugs by writing them to `coordination/proposals/` in Test Lab's data folder, and Test Lab puts each one in its ticket's approval queue, or files it at once when the bug permission is on and the ticket's own last run in Test Lab recorded its independent confirmation (a bug on a ticket Test Lab never ran waits). This needs the ticket assistant's propose-bugs change; without it, the proposal is answered with why. The status reads `● coordinator ready`, not a warning.
- **Watching**: switch **ticket watcher** on in the console header, or ask the coordinator in the console. The coordinator then also runs the project's ticket watcher ("start the QA pipeline") and works the tickets it hands over. Claude Code cannot give a running session a new prompt, so switching stops the coordinator and continues the same conversation with the other mode's prompt. Switching is refused while the coordinator holds a ticket, so a ticket in flight is not interrupted.
- **Off switch**: **keep running** in the console header. With it off, Test Lab starts the coordinator only when you press start. Stopping the coordinator from Test Lab also counts: it stays stopped until you start it again (or switch keep running off and on), and the status says `○ coordinator stopped`.
- **One phone, one holder.** Test Lab's runs and the coordinator share `.testlab/coordination/device-leases.json`, keyed by udid (`{"<udid>": {"holder", "ticket", "since", "heartbeat"}}`). Test Lab takes a phone before a run uses it and refuses the run's device commands while somebody else has it. On macOS and Linux a run also finds an `adb` of its own first (on its PATH, and in `ANDROID_HOME`, which for a run is a folder of links to your SDK; the SDK is not changed): it goes on to the real adb only for a phone the run has, so scripts and tools that start adb themselves are held to it too. What a run left running in the background is stopped when it ends, except the adb server. Not covered: an Appium server that was already running and is used by a tool of its own, and an adb called by its full path from inside a program. The coordinator uses `node device-lease.cjs take|beat|release|hold|status` in that folder. Each `take` of the coordinator is a holder of its own (`coordinator:<token>`), so two of its agents never share a phone; `beat` and `release` need the token `take` printed. A lease ends after 10 minutes without a heartbeat, and a file that cannot be read counts as in use. `auto-run.json` says for which projects auto-run is on, and whether Test Lab or the coordinator's session does it, and `events.jsonl` gets a line whenever a run lets go of a ticket or a phone.
- **No double work.** A project run (the Projects view) does not start on a ticket the coordinator holds, meaning the QA pipeline's claim in `.achilles/pipeline/current.json`, or a ticket the coordinator lists as its own in `coordination/held-by-coordinator.json` (it is told to keep that list). "Run" says which coordinator holds it, and the queue skips it with that reason. The other way round, Test Lab writes the tickets its project runs hold to `coordination/held-by-projects.json` in its data folder, and the coordinator is told to read that file before it claims or tests any ticket. That direction is an instruction to the coordinator, not a lock.

**Ticket assistant and console coordinator.** The ticket assistant discusses one ticket, and the console coordinator does anything with you. When you ask the ticket assistant to do something it cannot do itself (re-run a stage, re-caption evidence, change conventions, file something), it writes a request for the coordinator. Test Lab shows that request as a card under the reply: the request, your own message (attached by Test Lab, not by the model), and **send to coordinator**, **edit** and **cancel**.

- Nothing is sent until you click send. The assistant reads ticket and evidence text that others wrote, so the click is what makes the request yours, and text in a reply that only looks like a card has no buttons.
- The click writes the request to `coordination/requests/<id>.json` and sends it to a running coordinator through `lets-code message`. A coordinator that is not running is started or continued with the request in its prompt. If you switched the coordinator off, the card offers **start the coordinator** instead.
- The coordinator checks the request file before it acts and writes its progress next to it (`<id>.status.json`). The card follows that progress (sent, working, done) and links to the console.

Where it is kept: `coordinator-settings.json` in Test Lab's data folder (`keepRunning`, `watcher` (ready or watching), `stoppedByUser`, optional `folder`), next to `coordinator.json` (which session is the coordinator) and the `coordination/` folder (held tickets, proposals, relayed requests).

**Status.** `● coordinator ready` (up in ready mode), `● loop watching`, `● loop working`, `● waiting for you` (the session says it is blocked, or it asked a question nobody has answered), `△ watcher not running` (only when the ticket watcher is switched on), `△ not polling` (Jira last polled over 45 minutes ago), `△ quiet` (nothing moved for 90 minutes) and `○ loop not running`. Whether the session is up comes from `claude agents --json`.

**Console.** Opening it sends nothing. Everything typed in it goes to the session, app shortcuts included, and the panel stays open on Esc while the terminal has the keyboard (Esc and Ctrl+C interrupt the loop, as they do in a terminal). "detach" and closing the panel leave the session running. The command is fixed in the main process; the window can only send keystrokes to it. There is no "yes" button outside the console on purpose: a yes pressed late would approve whatever the loop is asking by then.

**Start, stop, restart.** Stop is `claude stop <id>`: the conversation is kept, a ticket stage in flight stays claimed, and Test Lab does not start the coordinator again until you do. Restart of a session Test Lab started is a stop and a continue: it comes back with its conversation, in the mode the watcher switch says, and with a new proof for its Jira requests (Claude Code's own `claude respawn <id>` can hand none over). When Test Lab is killed between the two, the coordinator is started again at the next launch, or, with "keep running" off, a notification says once that it is stopped. A session started outside Test Lab is restarted with `respawn` and never gets the proof, so what it asks for in Jira waits for your click; Settings → Coordinator says how to go on in a session Test Lab starts, and can take handover notes along (the old session writes them to `handover-draft.md` in its coordination folder when you ask it to, you read and change them, the new one is pointed at `handover.md` in its own). Notes are kept whole and their length is shown; past a million characters they are not taken over, and the old session can be asked for shorter ones. A secret in them is taken out, by the check that posting has, with the values of the `.env` files. Start continues the loop's stopped session when there is one (`claude --bg --resume <session> "<prompt for the mode>"`), and only otherwise starts a new one (`claude --bg --name "QA Loop" --permission-mode auto "<prompt for the mode>"`, with `--add-dir` only for a project folder outside its folder). The permission mode is `auto`, which is what Test Lab's start has always used; a continued session keeps the options it was started with. It refuses when the loop is already running, when another loop-like session exists in, above or inside the folder, or when Claude Code's session list cannot be read, since two loops would claim and post twice. Test Lab remembers which session is the loop (`coordinator.json` in its data folder), and otherwise looks for a stopped session named like the loop in the folder, so that a stopped loop is continued and not doubled. The app asks Claude Code for its session list every 20 seconds while it is open.

**Console limits.** The terminal uses `node-pty`, which ships ready-made for macOS and Windows; on Linux it is compiled at install and needs build tools. Only macOS has been run. The console needs Claude Code 2.1 or later (`claude attach`).

## Notifications

Test Lab tells you, once per event, when a run has waited a minute for your answer, a draft (or a bug the assistant proposed) is ready for your approval, a run did not finish, posting to Jira or GitHub failed, the QA coordinator stopped or needs your OK, and when Achilles was updated. Clicking a notification opens that ticket in Projects, or the console for the coordinator. Each kind can be switched off in Settings → Notifications (all are on by default; kept in `notifications.json` in Test Lab's data folder).

**This computer.** Every five minutes Test Lab looks at five things: free disk (a line under 50 GB, red under 25 GB), the last good Jira check while auto-run is on (red after three missed checks or a refused token), something waiting for your answer for over two hours, the phone and Appium while a phone ticket waits, and the last Time Machine backup (red after 48 hours). What is wrong is one line in the header with what to do, and one notification when it turns red; it never stops a run. Settings → This computer lists all five; "known: quiet for a week" silences one. While auto-run is on, a run is in progress or a phone is in use, Test Lab keeps the Mac from going to sleep by itself; the screen may go dark, and closing the lid still sleeps. On battery it lets go below 20 %, and also while auto-run is on but the queue is empty and nothing runs: Jira is then not checked while the Mac sleeps.

**A full disk.** What Test Lab cannot save it keeps in memory and saves as soon as there is room. It tells you once; until then no ticket starts and nothing is sent to Jira or GitHub, and afterwards the queue goes on by itself. A verdict a run had written completely is used, also after a restart, instead of testing again. Make room before you close Test Lab: what is only in memory is lost with it.

Test Lab cannot say that it is not running itself. `sh scripts/watchdog.sh install` adds a small launch agent that says "Test Lab is not running while auto-run is on", once; `uninstall` removes it. Nothing installs it for you.

macOS decides whether an app may notify and does not tell the app. "send a test notification" in Settings shows what macOS did with one: taken (if you still saw nothing, notifications for Test Lab are off or a Focus mode is on), refused, or no answer. "open System Settings → Notifications → Test Lab" opens that pane.

In development the app runs from Electron's own bundle, which `scripts/dev-name.js` (run at install and before `npm start`) renames to "Test Lab" and gives its own bundle id, `com.civitas-cerebrum.testlab.dev`, re-signing it ad hoc so its signature covers the change. macOS then lists, asks about and remembers notifications for Test Lab itself instead of the shared `com.github.Electron`. Anything that knew the app by its old id needs it again: macOS asks once for notification permission, and a tool that was given access to the app by bundle id (computer use, for example) needs that access again for `com.civitas-cerebrum.testlab.dev`. The window checks' headless clone of the bundle gets yet another id, `com.civitas-cerebrum.testlab.windowcheck`, so a test run never registers as your Test Lab, and its notifications are recorded, never shown.

## Configuration

**Keys.** `j`/`k` move · `Enter` open · `Esc` close · `/` search · `b` board · `1`–`6` tabs · `r` refresh · `←`/`→` in the viewer · `p` projects · `c` chat · `,` settings

**Settings and onboarding for an attached loop.** `⚙ settings` (or `,`) edits the files the QA workflow already reads; Test Lab keeps no copy of its own. Its **Jira queries** section edits a project's pickup query and saved filters.

| Section | File |
| --- | --- |
| Role, test-automation checkout, Atlassian email | `~/.config/<pipeline>/env` |
| Atlassian API token | the file `JIRA_API_TOKEN_FILE` names (default `~/.config/<pipeline>/jira-token`) |
| Shared test environment accounts and service keys | `.env.<environment>` in the checkout |
| Local environment | `.env` in the checkout |

Only the keys you change are rewritten; every other line and comment stays as it was, and the files end up readable by you alone (mode 600). An empty field means "keep what is saved". Saved secrets are never sent back to the window: a secret field shows only whether something is saved. The app refuses to display or open `.env*` and token files.

On a machine with no pipeline settings file, a six-step **Getting started** wizard opens by itself (also under File → Onboarding…). It asks for the checkout, your Atlassian sign-in, the trunk test accounts and the service tokens, says where each comes from, and ends with a ready message listing what is still missing, to send to the QA lead. It does not install the plugins: it points to `node scripts/onboard.mjs` for that.

**Where Test Lab keeps its data.** Projects (`projects.json`), the encrypted vault (`vault.json`), per-project state and run logs (`projects/`), downloaded Achilles releases (`achilles/`) and the Jira title cache live in the app's user-data folder. No secret is stored in `projects.json`.

## Development

```bash
npm install          # on macOS also renames the dev Electron bundle to "Test Lab.app", so the Dock and menu bar say Test Lab
npm start            # run the app
npm test             # product tests (node tests/product.test.js)
npm run test:window  # drives the real window against a stand-in Jira and the scripted engine
npm run index        # what the loop reader sees, without the window
```

The window checks run headless: the window is never shown and takes no focus, and on macOS the app is not a Dock or ⌘Tab app (it starts from a clone of the Electron bundle marked `LSUIElement`); screenshots still go to the `shots` folder. Set `TEST_LAB_SHOW_WINDOW=1` to watch a run (the window then opens behind your own, without focus). Headless mode is verified on macOS only.

`bin/test-lab.js` is the `test-lab` command the npm package installs: it downloads Electron on first run if npm skipped Electron's install script (newer npm versions skip install scripts by default), then starts the app. `src/pkgdir.js` finds dependencies whether they sit in the app's own `node_modules` or, after an npm install, in a parent one.

Build installers with electron-builder:

```bash
npm run pack         # unpacked app for this OS, in dist/
npm run dist         # installer for this OS (macOS: a drag-to-Applications .dmg and a .zip, in dist/)
npm run dist:all     # macOS, Windows and Linux targets
```

**Releases.** Electron stays a dev dependency in the repository (electron-builder requires it); `npm run prepare:npm` makes it a regular dependency just before `npm publish`, since the npm package launches the app with it. Publishing a GitHub release runs `.github/workflows/publish.yml`: the tag (`v1.2.3`) becomes the version, the package goes to npm as `@civitas-cerebrum/test-lab` (with provenance), and the macOS `.dmg` and `.zip` are built on an Apple silicon runner and attached to the release.

Only the macOS build has been run. The macOS app is ad-hoc signed, not signed with an Apple Developer ID or notarized, so the first launch needs right-click → Open.

**Environment variables for development and tests.** Most are honoured only when the app is not packaged.

| Variable | Effect |
|---|---|
| `TEST_LAB_USERDATA` | Use this folder as the app's data folder (unpackaged only). Only one Test Lab runs per data folder: a second launch brings the first one's window to the front and quits. A launch that sets any other `TEST_LAB_` test variable without this one does not start (exit code 3), and neither does the window checks' copy of the app, so a test run never works on your own data. |
| `TEST_LAB_ENGINE=fake` | A scripted engine: the same events and requests as a real run, no model and no cost (unpackaged only). |
| `TEST_LAB_JIRA_BASE` | Send Jira requests to this base URL, for example `tests/jira-stub.js` (unpackaged only). |
| `TEST_LAB_GITHUB_BASE` | Send pull-request comments to this GitHub API base. |
| `TEST_LAB_NPM_REGISTRY` | Ask this registry for Achilles updates (unpackaged only). |
| `TEST_LAB_CLAUDE_BIN` | Use this `claude` binary. |
| `TEST_LAB_LETS_CODE_BIN` | Use this `lets-code` binary for "send as a note". |
| `TEST_LAB_GUIDED_BIN` | The guided setup finds its programs (`npm`, `claude`, `lets-code`…) only in this folder (unpackaged only). Under `TEST_LAB_HARNESS` without it, it finds none, so no check starts a real install. |
| `TEST_LAB_GUIDED_TIMING` | Window checks: shorter waits for the guided setup, as JSON (unpackaged only). |
| `TEST_LAB_HARNESS` | Load this script with the window, to drive it (unpackaged only). |
| `TEST_LAB_PIPELINE_NAME` | The name of the terminal QA pipeline the loop views look for. |
| `TEST_LAB_WORKSPACE` | The checkout the loop views read. |
| `TEST_LAB_COORDINATOR_JOB` | Treat this Claude Code job as the loop's coordinator (unpackaged only). |
| `TEST_LAB_SESSIONS_HOME` | Read Claude Code's background sessions from this folder instead of the home folder (unpackaged only). |
| `TEST_LAB_BIN_DRY`, `TEST_LAB_ELECTRON_DIR`, `TEST_LAB_PTY_DIR` | Product checks: `bin/test-lab.js` runs its setup step (app name and id, terminal helper) on these stand-in folders and stops before starting Electron. |
| `TEST_LAB_SETUP_FACTS`, `TEST_LAB_SETUP_MS` | Window checks: a file with what the check of this computer finds (`{ disk, backup, appium }`), and how often it looks. |
| `TEST_LAB_KEEP=1` | Checks keep their temp folder (screenshots) after a pass; else a pass leaves nothing and the last three failures stay. A folder older than a day is swept even when a program still has it as its `TMPDIR` or only changes files two levels down, unless that program has a file open in it, works in it or names it in its command. |
| `TEST_LAB_NOTIFY_FAIL` | Window checks: the recorded notifications report this refusal instead of being taken. |
| `TEST_LAB_HEALTH_MS` | Check the coordinator this often instead of every 20 seconds (unpackaged only; the window checks). |

Window checks never start a real coordinator. With `TEST_LAB_HARNESS` set, Test Lab starts one only when `TEST_LAB_CLAUDE_BIN` names a stand-in: `tests/fake-claude-tui.js` keeps its sessions in `TEST_LAB_SESSIONS_HOME` and logs each call to `TEST_LAB_CLAUDE_LOG`, and `tests/fake-lets-code.js` logs relayed messages to `TEST_LAB_LETS_CODE_LOG`. `TEST_LAB_CLAUDE_CONFIG` stands in for `~/.claude.json` (unpackaged only): the stand-in refuses `--bg` in or with an untrusted folder, refuses every start while a `refuse-trust` file is in its sessions folder, and fails a start with the text of a `fail-start` file in its sessions folder.

The website lives in [`site/`](site/) and is published to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main` that changes it.

## License

Not decided yet: `package.json` marks the package `UNLICENSED`. Test Lab is powered by Claude and built on the Claude Agent SDK and [Achilles](https://github.com/civitas-cerebrum/achilles). Third-party licences: [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) (`node scripts/notices.js` regenerates it).
