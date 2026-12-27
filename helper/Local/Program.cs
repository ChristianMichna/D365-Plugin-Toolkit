#nullable enable
using System.Text;
using System.Text.Json;
using PluginToolkit;

// The code of the user may write to the console. Only messages belong into the stream.
var (input, output) = (Console.OpenStandardInput(), Console.OpenStandardOutput());
Console.SetOut(TextWriter.Null);
Console.SetIn(TextReader.Null);
// The .NET Framework knows the old code pages of Windows without being told.
Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

Rpc? window = null;
// Of the class LocalRun, but of the copy that fits the SDK of the user.
dynamic? run = null;
window = new Rpc(input, output, async (method, given) =>
{
    switch (method)
    {
        case "platform/initialize":
            return new { protocol = "jsonrpc-stdio-v1", protocolVersion = 1 };
        case "platform/shutdown":
            Environment.Exit(0);
            return null;
        case "start":
            run = OwnCopy.For(given.GetProperty("sdk").EnumerateArray().Select(file => file.GetBytesFromBase64())).CreateInstance(typeof(LocalRun).FullName!, false, default, null,
                [(Func<string, string>)Ask, (Action<string, int[]>)((recording, frames) => window!.Tell("stopped", new { recording, frames })), Breakpoints(given)], null, null);
            // One program is there for one run.
            var recording = await Task.Factory.StartNew(() => (string)run!.Run(given.GetProperty("request").GetString()!), TaskCreationOptions.LongRunning);
            return new { recording };
        case "resume":
            run?.Resume(given.GetProperty("how").GetString()!);
            return null;
        case "breakpoints":
            run?.StopAt(Breakpoints(given));
            return null;
        default:
            throw new NotSupportedException($"The program does not know \"{method}\".");
    }
});
await window.Listen();
// The window is gone. The run may still wait in a line.
Environment.Exit(0);

string Ask(string request) => window!.Ask("environment", new { request }).GetAwaiter().GetResult().GetProperty("answer").GetString()!;

static (string File, int Line)[] Breakpoints(JsonElement given) =>
    given.GetProperty("breakpoints").EnumerateArray().Select(at => (at.GetProperty("file").GetString()!, at.GetProperty("line").GetInt32())).ToArray();
