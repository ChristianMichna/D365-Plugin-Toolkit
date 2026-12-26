# D365 Plugin Toolkit

A tool for the Power Platform ToolBox (PPTB) that runs local plug-in code of Dynamics 365 / Dataverse directly in a Dev environment, without registering it,
and shows afterwards what every line did.

The [concept](https://claude.ai/artifact/BzkVKxDkrTVksuA5XD16J3) (German) holds the plan, the measurements and the limits.

## State

The helper is done, the window comes next. The helper (`helper/`) is a small Custom API for a Dev environment. It gets a build with the call and

- names the plug-in classes in it, and the DLLs it still needs,
- runs one of them in the sandbox, inside the transaction of the call and with the real services,
- records every line with its variables, also in lambdas, iterators and async methods, every call of the environment with its answer and duration, traces and
  exceptions, and finds the line behind an error that the code has caught and wrapped,
- reads PDB files in the portable format and in the old one of Windows. Without a PDB a build still runs, but only its calls are recorded, and nothing ends an endless loop before Dataverse does,
- rolls everything back, unless the data shall stay,
- ends a run after 100 seconds, before Dataverse does, so that an endless loop has a recording too. Of a long loop it keeps the first 5,000 and the last
  2,000 steps.

What it cannot do: roll back a call of another service, and show the lines of other plug-ins that the code sets off. In the second branch of an `if`, a
variable without a value yet can show as 0 or null, like in the debugger of Visual Studio.

## Development

The helper needs the .NET SDK 8 or newer, on any system.

| Task                         | Command                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| Build the file for Dataverse | `dotnet build -c Release helper/Helper`                                               |
| Tests                        | `dotnet build -c Release helper/Samples/Sales`, once, then `dotnet test helper/Tests` |

`helper/Helper/PluginToolkit.snk` is in the repository on purpose. Dataverse takes only signed assemblies, and the key gives the assembly its name. It protects
nothing.

[Mono.Cecil](https://github.com/jbevain/cecil) (MIT, © Jb Evain and Novell) travels inside the helper, see `THIRD-PARTY-NOTICES.md`.
