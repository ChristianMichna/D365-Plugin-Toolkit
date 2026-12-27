# D365PluginToolkit.Local

A part of the [D365 Plugin Toolkit](https://github.com/ChristianMichna/D365-Plugin-Toolkit), a tool for the Power Platform ToolBox (PPTB). It runs plug-in code
of Dynamics 365 / Dataverse on your own computer, so that the run can stop at breakpoints and go on line by line.

The ToolBox downloads and starts it when you choose "Run with breakpoints" in the tool, after asking you once for each version. You do not need to install it, and it is of
no use on its own.

## What it does

- It gets the plug-in assembly you have built, its PDB and the DLLs next to it from the window of the tool, over its standard input.
- It runs the class you have chosen. Before every line it writes down the variables, and at a breakpoint it waits.
- When the code calls Dataverse, it hands the call to the window. The window sends it to the environment with the connection you have chosen in the ToolBox.
- It ends with the run, or when the window closes.

## What it does not do

- It opens no connection to anything: no web service, no telemetry, no updates. Your plug-in code can do so itself, as it could anywhere else.
- It never gets a password, a token or the address of your environment.
- It writes no files. What it has recorded goes to the window and is gone when that closes.
- It contains no code or data of any customer, and not the SDK of Microsoft: that one comes from your own build folder.

Your plug-in code runs with the rights of your user, like a unit test in Visual Studio. Only run code that you trust.

## Check it yourself

GitHub builds and publishes this package from the public source. No person uploads it, and there is no key that could be stolen. Every file with code of this
project is signed with its origin. Unpack the package (it is a ZIP file) and run

```
gh attestation verify tools/net8.0/any/D365PluginToolkit.Local.dll --repo ChristianMichna/D365-Plugin-Toolkit
```

The answer names the commit and the workflow run the file comes from. The source is in `helper/Local` and `helper/Helper`.

## Licences

MIT. All libraries in the package are MIT too, see `NOTICES.md`.
