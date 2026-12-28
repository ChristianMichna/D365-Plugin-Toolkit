# D365PluginToolkit.Local

A part of the [D365 Plugin Toolkit](https://github.com/ChristianMichna/D365-Plugin-Toolkit), a tool for the Power Platform ToolBox (PPTB). It runs plug-in code
of Dynamics 365 / Dataverse on your own computer, so that the run can stop at breakpoints and go on line by line.

The ToolBox downloads and starts it when you start a run in the tool that stops at a line you have marked. It asks you before: you allow it once, or for this version of the tool.
You do not need to install it, and it is of no use on its own.

## What it does

- It gets the plug-in assembly you have built, its PDB and the DLLs next to it from the window of the tool, over its standard input.
- It runs the class you have chosen. Before every line it writes down the variables, and at a breakpoint it waits.
- When the code calls Dataverse, it hands the call to the window. The window sends it to the environment with the connection you have chosen in the ToolBox.
- The window ends it after each run, and it ends by itself when the window is gone.

## What it does not do

- It opens no connection to anything: no web service, no telemetry, no updates. Your plug-in code can do so itself, as it could anywhere else.
- It never gets your password or a token, and it asks for no address of your environment. Only your plug-in code can ask Dataverse for that, like in the sandbox.
- It writes no files. What it has recorded goes to the window and is gone when that closes.
- It contains no code or data of any customer, and not the SDK of Microsoft: that one comes from your own build folder.

Your plug-in code runs with the rights of your user, like a unit test in Visual Studio. Only run code that you trust.

## What it gets to see

Everything the plug-in would see in Dataverse: the inputs, the rows it reads, and for a registered step also its configurations, **the secure one included**. They
are in the memory of this program for as long as it runs. The recording says "(secure configuration)" instead, but shows the parts the code takes out.

## What is different from a run in Dataverse

- **Nothing your code writes stays, and therefore writes happen more than once.** Dataverse rolls back after every single call. Each new call brings all earlier writes of the run along, in one
  transaction, so that the code finds them. Other plug-ins on these tables run again each time, and what cannot be rolled back happens again: numbers of autonumber
  columns, calls of other services by those plug-ins, and what those plug-ins or Custom APIs write to elastic and virtual tables. That stays, as after any call that Dataverse rolls back.
- **A run is always one transaction.** Many writes that Dataverse refuses end it, such as a `Delete` of a record that is not there: after that Dataverse finds nothing
  of what the code has saved, and refuses to save more, also when the code catches the error. A plug-in in a transaction meets the same in Dataverse. Asynchronous steps
  and those in PreValidation can run there without one, and then their earlier writes stay and later ones work.
- Records the code creates keep their id during the run, whether with a Create or an Upsert. Those that Dataverse creates for other messages, such as `QualifyLead`, get a new id with each
  call, and so do those of an Upsert in a batch that does not return its responses, and new related records inside an Upsert.
- The code itself cannot create, change, delete or connect rows of elastic and virtual tables, because Dataverse takes nothing back there. The run ends with a message that says so.
- The code runs on .NET 8 or newer instead of the .NET Framework. What exists only there does not work, such as `AppDomain.CreateDomain`.
  `OrganizationServiceContext.AddObject` of the SDK needs Windows. The language is the one of Dataverse, but modern .NET writes some values differently
  (`0.1 + 0.2` becomes `0.30000000000000004` instead of `0.3`), and the time zone is the one of your computer instead of UTC.
- The code gets the context, the tracing service and the organization service. An `ILogger` is there: it runs what the code gives it to run, but writes nothing. The run ends when
  the code uses another service, such as the one for service endpoints.

## Check it yourself

GitHub builds and publishes this package from the public source. No person uploads it, and there is no key that could be stolen. Every file with code of this
project is signed with its origin. Unpack the package (it is a ZIP file) and run

```
gh attestation verify tools/net8.0/any/D365PluginToolkit.Local.dll --repo ChristianMichna/D365-Plugin-Toolkit --format json
```

The command fails when the file does not come from there. Its answer names the commit (`sourceRepositoryDigest`) and the workflow run (`runInvocationURI`). The source is in `helper/Local` and `helper/Helper`.

## Licences

Proprietary, all rights reserved, see `LICENSE`. All libraries in the package are MIT, see `NOTICES.md` and the folder `notices`.
