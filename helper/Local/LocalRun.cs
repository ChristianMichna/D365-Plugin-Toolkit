#nullable enable
using Microsoft.Xrm.Sdk;

namespace PluginToolkit;

/// <summary>One run on the computer of the user. It stops before a line until it is told how to go on.</summary>
/// <param name="environment">Asks the helper in the environment. Request and answer are packed.</param>
/// <param name="stopped">Gets the packed recording so far. Its last line is the one that is next.</param>
public sealed class LocalRun(Func<string, string> environment, Action<string> stopped, (string File, int Line)[] breakpoints) : IDebugger
{
    readonly SemaphoreSlim resumed = new(0);
    readonly object oneAtATime = new();
    volatile (string File, int Line)[] breakpoints = breakpoints;
    /// <summary>"start", "continue", "into", "over" or "out".</summary>
    volatile string how = "start";
    int stoppedDepth;
    string className = "";

    public string Run(string packed)
    {
        Assemblies.Install();
        var request = Wire.Read<Request>(packed);
        className = request.ClassName.Split('.', '+').Last();
        return Wire.Write(Runner.Run(request, new RemoteServices(Ask), this));
    }

    public void Resume(string how)
    {
        this.how = how;
        resumed.Release();
    }

    public void StopAt((string File, int Line)[] breakpoints) => this.breakpoints = breakpoints;

    Answer Ask(Request request)
    {
        request.Helper = Work.Version;
        return Wire.Read<Answer>(environment(Wire.Write(request)));
    }

    void IDebugger.Before(Recorder recorder, int depth, Method method, int line)
    {
        // Another thread of the code waits until this one goes on.
        lock (oneAtATime)
        {
            if (!breakpoints.Contains((method.File, line)) && !IsStep(depth, method)) return;
            stoppedDepth = depth;
            stopped(Wire.Write(recorder.Finish([], null)));
            resumed.Wait();
        }
    }

    bool IsStep(int depth, Method method) => how switch
    {
        // Without a breakpoint the user begins in the class itself, not in what it is built on.
        "start" => breakpoints.Length == 0 && method.Name.StartsWith(className + ".", StringComparison.Ordinal) && !method.Name.EndsWith("ctor", StringComparison.Ordinal),
        "into" => true,
        "over" => depth <= stoppedDepth,
        "out" => depth < stoppedDepth,
        _ => false,
    };
}
