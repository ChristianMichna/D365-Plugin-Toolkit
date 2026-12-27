#nullable enable
using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Channels;
using Xunit;

namespace PluginToolkit.Tests;

/// <summary>Runs the program for the computer of the user the way the ToolBox does, with the sandbox as the environment.</summary>
public class LocalTests
{
    static readonly (string, int)[] Nowhere = [("", 0)];
    static readonly string Approve = Source("ApproveOpportunity.cs");

    public static TheoryData<string, Request> Runs => new()
    {
        { "calls of every shape", Sandbox.Run("CallShapes") },
        { "Custom API", Sandbox.Run("ApproveOpportunity", Sandbox.Target) },
        { "crash", Sandbox.Run("WatchAccount") },
        { "step before saving", StepTests.Run("Update", 20, StepTests.Change(("telephone1", "030 1")), StepTests.Before) },
        { "step after saving", StepTests.Run("Create", 40, StepTests.Change(("telephone1", "030 1")), new Image { Alias = "after", Type = 1 }) },
    };

    [Theory]
    [MemberData(nameof(Runs))]
    public async Task Without_a_stop_it_records_the_same_as_the_environment_and_nothing_stays(string _, Request request)
    {
        var there = new Sandbox().WithValue(80000).Record(request);
        var environment = new Sandbox().WithValue(80000);
        using var local = new Local(environment);
        var here = await local.Finish(request, Nowhere);
        Assert.Equal(Written(there), Written(here));
        Assert.DoesNotContain(environment.Rows, row => row.LogicalName == "task");
    }

    [Fact]
    public async Task Without_a_breakpoint_it_stops_in_the_class_itself_and_goes_on_line_by_line()
    {
        using var local = new Local(new Sandbox().WithValue(80000));
        var end = local.Start(Sandbox.Run("ApproveOpportunity", Sandbox.Target));
        Assert.Equal((Approve, 9), Place(await local.Stop()));
        async Task<int> Go(string how)
        {
            local.Resume(how);
            var (file, line) = Place(await local.Stop());
            Assert.Equal(Approve, file);
            return line;
        }
        Assert.Equal(10, await Go("over"));
        Assert.Equal(11, await Go("over"));
        Assert.Equal(14, await Go("over"));
        Assert.Equal(15, await Go("over"));
        Assert.Equal(32, await Go("into"));
        Assert.Equal(33, await Go("over"));
        Assert.Equal(16, await Go("out"));
        local.Resume("over");
        var stopped = await local.Stop();
        Assert.Equal("50000", stopped.Values("ApproveOpportunity.Run", "limit").Single());
        Assert.Null(stopped.Error);
        local.Resume("continue");
        Assert.Equal("2", (await end).Output("ApprovalCount"));
    }

    [Fact]
    public async Task It_stops_at_a_breakpoint_every_time_and_can_get_another_one_on_the_way()
    {
        using var local = new Local(new Sandbox().WithValue(80000));
        var end = local.Start(Sandbox.Run("ApproveOpportunity", Sandbox.Target), (Approve, 20));
        var first = await local.Stop();
        Assert.Equal((Approve, 20), Place(first));
        Assert.Equal(["1"], first.Values("ApproveOpportunity.Run", "step"));
        local.Resume("continue");
        Assert.Equal(["1", "2"], (await local.Stop()).Values("ApproveOpportunity.Run", "step"));
        local.SetBreakpoints((Approve, 27));
        local.Resume("continue");
        Assert.Equal((Approve, 27), Place(await local.Stop()));
        local.Resume("continue");
        Assert.Null((await end).Error);
    }

    [Fact]
    public async Task It_works_with_an_sdk_that_does_not_know_the_newest_context()
    {
        using var local = new Local(new Sandbox(), typeof(LocalTests).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>().Single(entry => entry.Key == "OldSdk").Value!);
        Assert.Equal("0", (await local.Finish(Sandbox.Run("PlanVisit", new Input { Name = "Account", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() }), Nowhere)).Output("Open"));
    }

    [Fact]
    public async Task What_the_environment_cannot_answer_ends_the_run_with_its_words()
    {
        using var local = new Local(new Sandbox()) { Failure = "The connection is gone" };
        var problem = await Assert.ThrowsAsync<InvalidOperationException>(() => local.Finish(Sandbox.Run("PlanVisit"), Nowhere));
        Assert.Equal("The connection is gone", problem.Message);
    }

    [Fact]
    public async Task The_program_ends_with_its_window_also_in_the_middle_of_a_run()
    {
        using var local = new Local(new Sandbox().WithValue(80000));
        _ = local.Start(Sandbox.Run("ApproveOpportunity", Sandbox.Target));
        await local.Stop();
        await local.Close();
    }

    static string Source(string name) => Path.GetFullPath(Path.Combine(Sandbox.Here(), "../Samples/Sales", name));

    /// <summary>The line that is next.</summary>
    static (string File, int Line) Place(Recorded stopped)
    {
        var last = stopped.Raw.Events.Last();
        Assert.Equal("l", last[0]);
        var method = stopped.Raw.Methods[Convert.ToInt32(stopped.Events("e").Last(entry => Equals(entry[1], last[1]))[2])];
        Assert.Contains(Convert.ToInt32(last[2]), method.Lines);
        return (method.File, Convert.ToInt32(last[2]));
    }

    /// <summary>Without what is new in every run: times and ids.</summary>
    static string Written(Recorded run)
    {
        foreach (var entry in run.Events("l")) entry[3] = 0;
        foreach (var entry in run.Events("c")) entry[7] = entry[8] = 0;
        run.Raw.DurationMs = 0;
        if (run.Raw.NewId != null) run.Raw.NewId = "new";
        var text = JsonSerializer.Serialize(run.Raw, new JsonSerializerOptions { WriteIndented = true });
        return Regex.Replace(text, "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", id => id.Value.StartsWith("6f1c2a40") || id.Value.StartsWith("11111111") ? id.Value : "id");
    }

    sealed class Local : IDisposable
    {
        static readonly string Program = Path.Combine(Sandbox.Here(), $"../Local/bin/{(AppContext.BaseDirectory.Contains("Release") ? "Release" : "Debug")}/net8.0/D365PluginToolkit.Local.dll");
        readonly Process process;
        readonly Rpc rpc;
        readonly string sdk;
        readonly Channel<Recorded> stops = Channel.CreateUnbounded<Recorded>();
        /// <summary>What the environment says instead of an answer.</summary>
        public string? Failure { get; init; }

        public Local(Sandbox environment, string? sdk = null)
        {
            this.sdk = sdk ?? Path.GetFullPath(Path.Combine(Sandbox.Here(), "../Samples/Sales/bin/Debug/net462"));
            process = Process.Start(new ProcessStartInfo("dotnet", [Program]) { RedirectStandardInput = true, RedirectStandardOutput = true })!;
            rpc = new Rpc(process.StandardOutput.BaseStream, process.StandardInput.BaseStream, (method, given) =>
            {
                if (method == "stopped") stops.Writer.TryWrite(Read(given));
                if (method != "environment") return Task.FromResult<object?>(null);
                var (isRolledBack, text) = Failure == null ? environment.Send(given.GetProperty("request").GetString()!) : (true, Failure);
                if (isRolledBack && !text.StartsWith(Wire.Mark)) throw new InvalidOperationException(text);
                return Task.FromResult<object?>(new { answer = text.Replace(Wire.Mark, "") });
            });
            _ = rpc.Listen();
        }

        public async Task<Recorded> Start(Request request, params (string File, int Line)[] breakpoints)
        {
            try
            {
                return Read(await rpc.Ask("start", new
                {
                    request = Sandbox.Pack(request),
                    sdk = new[] { "Microsoft.Xrm.Sdk.dll", "Microsoft.Crm.Sdk.Proxy.dll" }.Select(name => File.ReadAllBytes(Path.Combine(sdk, name))),
                    breakpoints = Plain(breakpoints),
                }));
            }
            finally { stops.Writer.TryComplete(); }
        }

        public Task<Recorded> Finish(Request request, params (string File, int Line)[] breakpoints) => Start(request, breakpoints).WaitAsync(Longest);
        public Task<Recorded> Stop() => stops.Reader.ReadAsync().AsTask().WaitAsync(Longest);
        public void Resume(string how) => rpc.Tell("resume", new { how });
        public void SetBreakpoints(params (string File, int Line)[] breakpoints) => rpc.Tell("breakpoints", new { breakpoints = Plain(breakpoints) });

        public async Task Close()
        {
            process.StandardInput.Close();
            await process.WaitForExitAsync().WaitAsync(Longest);
        }

        static readonly TimeSpan Longest = TimeSpan.FromSeconds(20);
        static object Plain((string File, int Line)[] breakpoints) => breakpoints.Select(at => new { file = at.File, line = at.Line });
        static Recorded Read(JsonElement given) => new(Wire.Read<Recording>(given.GetProperty("recording").GetString()!));

        public void Dispose()
        {
            if (!process.HasExited) process.Kill();
            process.Dispose();
        }
    }
}
