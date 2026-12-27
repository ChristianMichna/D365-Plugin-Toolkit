#nullable enable
using Microsoft.Xrm.Sdk;

namespace PluginToolkit;

/// <summary>One run on the computer of the user. It stops before a line until it is told how to go on.</summary>
/// <param name="environment">Asks the helper in the environment. Request and answer are packed.</param>
/// <param name="stopped">Gets the packed recording so far and the calls that are open, the innermost first. The last line of that one is next.</param>
public sealed class LocalRun(Func<string, string> environment, Action<string, int[]> stopped, (string File, int Line)[] breakpoints) : IDebugger
{
    readonly SemaphoreSlim resumed = new(0);
    readonly object oneAtATime = new();
    volatile (string File, int Line)[] breakpoints = breakpoints;
    /// <summary>"start", "continue", "into", "over" or "out".</summary>
    volatile string how = "start";
    volatile bool isWaiting;
    /// <summary>The method the run has stopped in last, and the calls that were open then, the innermost first.</summary>
    Method? stoppedIn;
    int[] stoppedFrames = [];
    int stoppedThread, runThread, newestFrame;
    /// <summary>Which method has called which one. After an await, a method is no longer below the one that waits for it.</summary>
    readonly HashSet<(Method?, Method)> callers = [];
    string className = "";

    public string Run(string packed)
    {
        Assemblies.Install();
        runThread = Environment.CurrentManagedThreadId;
        var request = Wire.Read<Request>(packed);
        className = request.ClassName.Split('.', '+').Last();
        return Wire.Write(Runner.Run(request, new RemoteServices(Ask), this));
    }

    public void Resume(string how)
    {
        // Who presses a key twice wants to go on only once.
        if (!isWaiting) return;
        isWaiting = false;
        this.how = how;
        resumed.Release();
    }

    public void StopAt((string File, int Line)[] breakpoints) => this.breakpoints = breakpoints;

    Answer Ask(Request request)
    {
        request.Helper = Work.Version;
        try { return Wire.Read<Answer>(environment(Wire.Write(request))); }
        catch (Exception problem) { throw new RunEndedException(problem.Message); }
    }

    void IDebugger.Before(Recorder recorder, IEnumerable<int> frames, Method method, int line)
    {
        // Another thread of the code waits until this one goes on.
        lock (oneAtATime)
        {
            var frame = frames.First();
            if (frame > newestFrame)
            {
                newestFrame = frame;
                foreach (var caller in frames.Skip(1).Take(1)) callers.Add((recorder.MethodOf(caller), method));
            }
            if (!breakpoints.Contains((method.File, line)) && !IsStep(recorder, frame, method)) return;
            (stoppedIn, stoppedFrames, stoppedThread) = (method, frames.ToArray(), Environment.CurrentManagedThreadId);
            isWaiting = true;
            stopped(Wire.Write(recorder.Finish([], null)), stoppedFrames);
            resumed.Wait();
        }
    }

    /// <summary>From another thread, it goes back to the code that waits for it.</summary>
    bool IsBack(Method method) => stoppedThread != runThread && (Environment.CurrentManagedThreadId == runThread || callers.Contains((method, stoppedIn!)));

    bool IsStep(Recorder recorder, int frame, Method method) => how switch
    {
        // Without a breakpoint the user begins in the class itself, not in what it is built on.
        "start" => breakpoints.Length == 0 && method.Name.StartsWith(className + ".", StringComparison.Ordinal) && !method.Name.EndsWith(".ctor", StringComparison.Ordinal) && !method.Name.EndsWith(".cctor", StringComparison.Ordinal),
        "into" => true,
        // An async method goes on after an await as a new call.
        "over" => stoppedFrames.Contains(frame) || method == stoppedIn && recorder.MethodOf(stoppedFrames[0]) == null || IsBack(method),
        "out" => stoppedFrames.Skip(1).Contains(frame) || IsBack(method),
        _ => false,
    };
}
