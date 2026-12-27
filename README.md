# D365 Plugin Toolkit

A tool for the Power Platform ToolBox (PPTB) that runs local plug-in code of Dynamics 365 / Dataverse directly in a Dev environment, without registering it,
and shows afterwards what every line did.

The [concept](https://claude.ai/artifact/BzkVKxDkrTVksuA5XD16J3) (German) holds the plan, the measurements and the limits.

## State

The tool runs the class behind a Custom API, a registered plug-in step, or a class that is not registered yet, as if it were. Inputs, code and result stay in
view together: beside every line stands what it has done, and below the code what has changed, the variables and all calls of the environment. An AI such as
Claude Code can start trial runs itself, read what happened and compare two runs. A run can also stop at breakpoints and go on line by line. Inputs can be
saved and checked again after every build, and the real clicks of a user run with the new code by themselves.

1. **Install the helper** into the environment, with one click. It is a managed solution of its own, "Plugin Toolkit". The tool can remove it again,
   and nothing of it stays.
2. **Choose the folder** of your project. The tool finds the newest build, and the Custom APIs and steps that call it. It reads files only there, and writes none.
3. **Enter what it gets**, on the left. For a step you pick a record, see its values, and click those that change. "Open in D365" shows the record in the app.
   A class that is not registered yet first asks for the message, table and stage it is meant for.
   Or choose "Real click in D365": the tool waits, and every call you set off in the app comes up by itself and runs with your code, with exactly what
   Dataverse gave the plug-in there.
4. **Start.** A trial run rolls everything back. Data stays only when you choose so and confirm it, and never for a step. The arrow keys go through the code
   line by line. A click to the left of a line sets a breakpoint, and the next start stops there. Build again and press "Start": the new code runs. "Compare"
   in "Earlier runs" puts two runs next to each other: what has changed in the code, what came of it, and the line after which they went different ways.
5. **Save inputs** to check them after every build, with the result if you want it to be the same every time: the outputs, the changes of the `Target` and
   what the code writes in the environment. The ids of new records, dates such as 2027-01-31 and the order of
   columns and calls do not count, nor what a recording leaves out, such as `RelatedEntities`, alternate keys and the values inside an `ExecuteMultiple`.
   Ids the code makes itself and passes on in such a request do count, so save inputs like that without their result. "Check all" tries them with the newest
   build, always as trials, and says which ones do not come out as expected.

The tool refuses every connection that is not set to "Dev" in PPTB. Recordings hold real data and are gone when the window closes. Saved inputs stay in
the settings of PPTB on your computer, one list for each environment and project, with the values you have entered and the results you expect.

### The helper

The helper (`helper/`) is a small Custom API. It gets a build with the call and

- names the plug-in classes in it, and the DLLs it still needs,
- finds the names of tables and columns in its code, without running it: in records, queries, FetchXML and early-bound classes. It does not see names that
  the code puts together while it runs or hands to a method of its own, names in late-bound LINQ, and the code of other DLLs,
- runs one of them in the sandbox, inside the transaction of the call and with the real services,
- records every line with its variables, also in lambdas, iterators and async methods, every call of the environment with its answer and duration, traces and
  exceptions, and finds the line behind an error that the code has caught and wrapped,
- reads PDB files in the portable format and in the old one of Windows. Without a PDB a build still runs, but only its calls are recorded, and nothing ends an endless loop before Dataverse does,
- rolls everything back, unless the data shall stay,
- ends a run after 100 seconds, before Dataverse does, so that an endless loop has a recording too. Of a long loop it keeps the first 5,000 and the last
  2,000 steps.

For a step on Create, Update or Delete, the helper plays the part of Dataverse: it takes the images from the record, and hands over `Target`, stage, user and
configurations. Before a step in PostOperation it really makes the change, inside the transaction that is rolled back, so that the code finds it, and adds the
owner, status, users and times that Dataverse sets to `Target`. An Update already has user and time in PreOperation, except in elastic and virtual tables.
Before a new record is saved, these are missing, and default values of its other columns always are. Other plug-ins stay out of that change, and your user
needs the privilege for it (`prvBypassCustomBusinessLogic`, which administrators have). From PreOperation on, a step on Delete runs as SYSTEM like in
Dataverse, or as the user it is registered for. The helper reads the secure configuration itself. It is never in the recording as a whole: there it says "(secure
configuration)". A part of it that the plug-in takes out can still show, and one of less than four characters always does. A new record can use up a number of
an autonumber column. Steps on `CreateMultiple` and `UpdateMultiple` can only be run with a real call, because a list of records cannot be entered yet. For every other message
the plug-in runs without the operation itself, with the parameters it is given.

### Run with breakpoints

Mark lines with a click on their number. The next start then runs the same code on your computer instead of in the sandbox, and stops before each of them, and
where you step to. The keys are those of Visual Studio: F5 goes on, F10 to the next line, F11
into a call, Shift+F11 out of it, and Shift+F5 ends the run.
If the build spells the folder of the code in another way than the disk, the first start goes past them and says so. The next one stops.
While it waits you see the open calls and all variables, and can look back at every line before. At the end there is a recording like after any other run.

The program behind it (`helper/Local`) needs the .NET runtime 8 or newer and a version of PPTB that can start such programs (1.2.9 or newer). PPTB asks you
before it starts one: you allow it once, or for this version of the tool. It gets it from [nuget.org](https://www.nuget.org/packages/D365PluginToolkit.Local). [Its page](helper/Local/PACKAGE.md) says what it does, what it gets
to see, and how to check that it was built from this repository. In short:

- It has no connection and no sign-in of its own. Its calls go through the window to the helper in the environment. For a registered step that includes the secure
  configuration, which passes the window on its way to the program and is written nowhere.
- Nothing stays: it is always a trial, and data cannot be kept. Dataverse takes back every call on its own, so each new one brings the earlier writes along. **Other plug-ins on
  these tables therefore run several times**, and numbers of autonumber columns are used up.
- The ids Dataverse gives to the records of other messages, such as `QualifyLead`, change with every call.
- It runs under modern .NET with the time zone of your computer, not under the .NET Framework. Code that only works there needs the normal run.
- Many writes that Dataverse refuses end its transaction, such as a `Delete` of a record that is not there. After that Dataverse finds nothing of what the code has
  saved and refuses to save more, also when the code catches the error. A run with breakpoints does the same.
- Your code cannot write to elastic and virtual tables, because nothing could be taken back there. The run then ends and says so.

An AI cannot start such a run: PPTB starts programs only for a window.

### Real calls of a step

While you wait for a real click, Dataverse records the calls of the step the way it does for Microsoft's own profiler: the tool marks the step
(`enablepluginprofiler`) and turns on the plug-in trace log of the whole environment, for which your user needs the privilege to change its settings. Dataverse
needs up to half a minute to log a call, so the helper also listens along: it registers a step of its own, just like yours, that writes each call into a note
(table `annotation`) in the same transaction. That way a call is there within a second or two. When the change is refused, Dataverse takes the note back with
it, and the call comes out of the log. Another plug-in of the same rank can change the values after the helper has heard them and before it is the turn of your
step. When the log shows that, the call runs once more with those values. Before the helper listens, it tries out whether the environment takes such a note at
all, because a refused one would end the change it belongs to. Where it does not, only the log is left. The step never makes a change fail, writes nothing any
more after an hour, and other plug-ins and flows are left out when it writes. When the tool deletes the notes, those that wait for that are set off.

Everything is put back, and the step and its notes are deleted, when you stop, look at something else, or no call has come for ten minutes. Until then the tool
goes on waiting, and runs each new call with your code. Calls that a trial of the tool sets off itself are left out.

- If the window was closed before that, the next window of the tool for this environment does it. That also ends the wait of a window that is still open, which
  then says so.
- When PPTB gives a waiting window another connection, the settings of the environment before stay changed until the tool is opened for it again. The window says so, for the last such environment.
- The tool only knows of its own windows on your computer. When a colleague waits in the same environment, whoever is done first ends the wait of the other.

Once turned on, Dataverse can miss a call in the first half a minute. The recorded calls stay in the plug-in trace log, with all values, until Dataverse
deletes them after a day. Steps of managed solutions are left alone.

A run with a real call has the inputs, images and user of that call, and finds the environment as it is now. For a Create, Update or Delete in PostOperation the
helper makes the change of the call again, with your user, except when a new record is already there or a deleted one is already gone. Other messages, such as
`UpdateMultiple`, run without the operation itself. Only the window can record and run real calls, not an AI, and they cannot be saved as inputs.

### Limits

Every run is one transaction, also for an asynchronous step or one in PreValidation. Dataverse can run those without one, and then a write that is refused takes no earlier
one back.

What it cannot do: roll back a call of another service or what the code writes to an elastic or virtual table (Dataverse has no transaction there, and the helper
refuses to make the change of a step in one), and show the lines of other plug-ins that the code sets off. In the second branch of an `if`, a
variable without a value yet can show as 0 or null, like in the debugger of Visual Studio.

## For AI agents

"Use with AI" in the header tells users what they can ask and how to connect an AI (`src/ui/components/AiGuide.tsx`). A new action needs its line there and its text in `src/ui/i18n/`.

PPTB offers the tool to an AI through its MCP server (`pptb.config.json`). The AI calls it without a window (`src/headless.ts`, built to `dist/headless.cjs`):

- `{ "action": "list", "folder": "C:\\Source\\Contoso" }` names the classes, Custom APIs and registered steps of the newest build with what they need, and says when the code was changed
  after it. With several projects in the folder it also needs `"project"`,
- `{ "action": "check", "folder": "…" }` looks up the names of tables and columns the helper finds in the code (see above), and says which ones the environment does
  not have, without running anything. Of a column whose table the code does not say, such as one of the `Target`, it only knows whether any table has it,
- `{ "action": "run", "folder": "…", "target": "con_ApproveOpportunity", "inputs": [{ "name": "Target", "value": "<id>" }] }` runs one of them. The answer holds the
  error with its line, the code around it and the variables, the outputs, all calls of the environment, and traces,
- `{ "action": "run", "folder": "…", "target": "<name of a step>", "record": "<id>", "changes": [{ "name": "telephone1", "value": "030 1234" }] }` runs a step for a
  change of a record. The answer also holds what the step has made of the `Target`. For a class without a registered step, `"trigger"` describes one:
  `{ "message": "Update", "table": "account", "stage": "PreOperation", "images": [{ "alias": "before", "type": "PreImage" }] }`,
- `{ "action": "test", "folder": "…" }` runs all inputs the user has saved in the window, and says which ones do not come out as expected, with what is different,
- `{ "action": "recording", "run": 1, "step": 42 }` reads the steps up to one, with what each line has set, and with `"call"` one call with its whole request and
  answer.
- `{ "action": "compare" }` compares the last run with the one before it that had the same target and inputs, such as before and after a correction: the
  lines that have changed, the first variables with another value, the step after which the runs went different ways, outputs, and what the calls asked and got. `"before"` and `"run"`
  name other runs.

An AI only starts trial runs, which roll everything back. It cannot install the helper, keep data, save or change saved inputs, or use an environment that is not set to "Dev". It reads
files only below the folder it names. The last 20 runs stay in memory until PPTB closes, or as many as all saved inputs need for two rounds. The tool writes only the name of the action and
how it ended to the log. PPTB itself also logs the beginning of every call an AI makes, with the folder, the target and the first inputs (`agent-invocation.log`,
on your computer).

What the AI reads is real data of the environment, and it goes to whoever runs that AI. Use one your company allows for it.

## Share it with your team (private marketplace)

The team gets this tool and all others from one private marketplace in the ToolBox desktop app. The address, the setup and the rules for the key are in the
[README of the Dataverse Testdata Designer](https://github.com/ChristianMichna/dataverse-testdata-designer#share-it-with-your-team-private-marketplace).

A merge alone changes nothing for the team: a new version goes out when somebody starts a deployment at Cloudflare. That README says how. Cloudflare has no .NET
SDK for the helper, so `scripts/cloudflare-build.sh` gets it from Microsoft first.

## Development

It needs Node 22 and the .NET SDK 8 or newer, on any system. Start with `npm ci` and `npm run helper`, because the window brings the built helper along.

| Task                                 | Command                                                                                                                                                     |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Window with demo data                | `npm run dev`                                                                                                                                               |
| Everything CI checks of the window   | `npm run check`                                                                                                                                             |
| Build for PPTB                       | `npm run build`, then load this folder as a local tool                                                                                                      |
| Build the helper                     | `npm run helper`                                                                                                                                            |
| Tests of the helper                  | `dotnet build -c Release helper/Samples/Sales`, once, then `dotnet test helper/Tests`                                                                       |
| Contract with a real Dev environment | `DATAVERSE_URL=https://org.crm4.dynamics.com npm run test:contract:live`, after the builds above, `dotnet build -c Release helper/Local` and a sign-in code |

The recordings of the demo come from the helper itself. When their format changes, write them anew with `UPDATE_DEMO=1 dotnet test helper/Tests`.

`helper/Helper/PluginToolkit.snk` is in the repository on purpose. Dataverse takes only signed assemblies, and the key gives the assembly its name. It protects
nothing.

[Mono.Cecil](https://github.com/jbevain/cecil) (MIT, © Jb Evain and Novell) travels inside the helper. `THIRD-PARTY-NOTICES.md` holds its licence and
those of everything in the window.
