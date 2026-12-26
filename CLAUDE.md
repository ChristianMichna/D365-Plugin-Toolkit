# D365 Plugin Toolkit

A Power Platform ToolBox (PPTB) tool that runs local plug-in code directly in a Dev environment and shows what every line did. Plan, measurements and
decisions live in the concept (Claude Doc, German): https://claude.ai/artifact/BzkVKxDkrTVksuA5XD16J3. Read it before larger changes. The approved mockups:
https://claude.ai/artifact/Ji7fMw5Zy8yKtLLfVyZAbC.

## The helper (`helper/`, C#)

- `Helper/` is the plug-in behind the Custom API `plugkit_Run`, one signed file for .NET Framework 4.6.2. It gets a build with the call, puts a call of the
  recorder before every line (`Weaver.cs`, Mono.Cecil), runs it in the transaction of the call and answers with the recording. A trial run ends with an error on
  purpose, because only that rolls everything back.
- `Samples/` are builds the way a user has them. A new kind of code gets a sample there first.
- `Tests/` runs the sources of the helper under modern .NET, against a few rows in memory. `dotnet test helper/Tests` needs
  `dotnet build -c Release helper/Samples/Sales` once before.
- Raise `Version` in `Helper.csproj` with every change of the helper. Environments keep the version they have until the user updates it.

## How we work

- **Test first, meaningful tests only.** Write the failing test before the code, through public entry points. No tests that restate the implementation or mock
  internals.
- **KISS and clean code.** Nothing "for later". Code, comments and docs are English; UI texts come in German and English, and the tool starts in English.
- Larger changes are planned in the concept first, UI changes as mockups. Every PR is reviewed by a fresh `code-reviewer` agent, which only reports.
- **A PR that changes something the user sees in `npm run dev`, texts and errors included, is tried by a fresh `average-user` agent before the
  `code-reviewer`.** It runs in cloud sessions only: open its window with `node .claude/average-user/window.cjs <url>` in the background, then give it the
  goal of the PR in everyday words, without naming a button or a way. Fix a `BLOCKS` the PR caused and try again, at most three runs per PR. If the third
  still has one, the owner decides. A `BLOCKS` that was there before the PR does not hold up the merge: tell the owner. The PR description names the result.
- Checks run in the cloud and never take over the owner's screen.

## Rules that must not be broken

- **Recording never changes what the code does.** The recorder reads fields and never properties, and walks through no sequence that is not there yet.
- **Nothing stays unless the user says so.** A run is a trial with rollback by default. Only the user starts a run that keeps its data, never an AI.
- **Dev environments only.** The tool refuses every connection that PPTB does not call a Dev environment.
- The Custom API asks for the privilege to create plug-in assemblies. Whoever has it could register the code anyway.
- Recordings hold real data. They stay on the user's computer. On the way through PPTB they are packed so that no log or telemetry can read them.
- Security: no backend, no telemetry, no external endpoints. The tool never reads, logs or stores tokens. The only exception is the live contract test, which is
  never shipped and keeps its refresh token in the temp folder.
- Licences: only what may be given away for free. No copyleft in the tool, and not Microsoft's own debugger, which may only run in Microsoft's products.
