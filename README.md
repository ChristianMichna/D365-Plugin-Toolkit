# D365 Plugin Toolkit: the program for breakpoints

This repository holds the source of the NuGet package [D365PluginToolkit.Local](https://www.nuget.org/packages/D365PluginToolkit.Local). It is a part of the
D365 Plugin Toolkit, a tool for the Power Platform ToolBox (PPTB) that runs plug-in code of Dynamics 365 / Dataverse and shows what every line did. The ToolBox
starts the program when a run shall stop at a breakpoint. It is of no use on its own.

[The page of the package](helper/Local/PACKAGE.md) says what the program does, what it gets to see, what is different from a run in Dataverse, and how to check
that a published file was built from this repository.

| Folder                             | What it holds                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| [`helper/Local`](helper/Local)     | the program: it runs the code on your computer and hands its calls to the window of the tool |
| [`helper/Helper`](helper/Helper)   | the recorder it shares with the helper that the tool installs in a Dev environment           |
| [`helper/Samples`](helper/Samples) | plug-ins the tests run                                                                       |
| [`helper/Tests`](helper/Tests)     | the tests, which also run before each publication                                            |

## How a version is published

The tool is developed in [a repository of its own](https://github.com/ChristianMichna/dataverse-testdata-designer), together with the window. Before a
publication the folder `helper/` here is replaced with the one there, so a change made only here would be lost. Then somebody starts the workflow
[Publish the local program](.github/workflows/publish-local.yml). GitHub tests, builds and publishes the package. A published version can never be changed.

Up to version 1.0.0.12 the whole tool was developed here. The history shows all of it.

## Build and test

It needs the .NET SDK 8 or newer, on any system.

```
dotnet build -c Release helper/Samples/Sales
dotnet test helper/Tests
```

`helper/Helper/PluginToolkit.snk` is here on purpose. Dataverse takes only signed assemblies, and the key gives the assembly its name. It protects nothing.

## Licence

Proprietary, all rights reserved, see [LICENSE](LICENSE). The versions on nuget.org up to 1.0.0.12
and the source before 2026-12-28 were published under MIT, and stay so for everybody who has them.
[`helper/Local/NOTICES.md`](helper/Local/NOTICES.md) names the libraries in the package and their licences.
