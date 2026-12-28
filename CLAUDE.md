# D365 Plugin Toolkit: the program for breakpoints

Only the source of the NuGet package `D365PluginToolkit.Local`. The tool is developed in https://github.com/ChristianMichna/dataverse-testdata-designer, in
`tools/plugin-toolkit`.

- Never change `helper/` here. Change it there, then replace the whole folder with it, so that deleted files go too.
- `publish-local.yml` runs only when the owner says so: a version on nuget.org can never be changed or deleted.
- This repository stays public under this name. Customers check with it where the package comes from, and nuget.org trusts only its workflow.
