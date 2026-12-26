#nullable enable
using System.Reflection;
using Xunit;

namespace PluginToolkit.Tests;

public class RunTests
{
    static Recorded Shape(string shape) => new Sandbox().Record(Sandbox.Run("CodeShapes", new Input { Name = "Shape", Type = "String", Value = shape }));

    [Fact]
    public void Lists_the_plugin_classes_of_a_build()
    {
        var (rolledBack, text) = new Sandbox().Send(new Request { Do = "describe", Assembly = Sandbox.File("Contoso.Sales.dll"), Dependencies = [Sandbox.File("Contoso.Pricing.dll")] });
        var build = Sandbox.Read<Description>(text);
        Assert.False(rolledBack);
        Assert.Equal(["Contoso.Sales.ApproveOpportunity", "Contoso.Sales.CodeShapes"], build.Classes);
        Assert.Equal(("Contoso.Sales", "1.5.0.0"), (build.Assembly, build.Version));
        Assert.Empty(build.Missing);
    }

    [Fact]
    public void Names_the_assemblies_a_build_needs_and_did_not_bring()
    {
        var (_, text) = new Sandbox().Send(new Request { Do = "describe", Assembly = Sandbox.File("Contoso.Sales.dll") });
        Assert.Equal(["Contoso.Pricing"], Sandbox.Read<Description>(text).Missing);
    }

    [Fact]
    public void Runs_the_plugin_with_the_services_of_the_call_and_returns_its_answer()
    {
        var sandbox = new Sandbox().WithValue(80000);
        var run = sandbox.Record(Sandbox.Run("ApproveOpportunity", Sandbox.Target));
        Assert.Null(run.Error);
        Assert.Equal("2", run.Output("ApprovalCount"));
        Assert.Equal(["Approval 1: Framework 2027", "Approval 2: Framework 2027"], sandbox.Created.Select(row => row["subject"]));
        Assert.Equal(["2 approvals"], run.Events("t").Select(entry => entry[1]));
    }

    [Fact]
    public void Rolls_back_unless_the_data_shall_stay()
    {
        var request = Sandbox.Run("ApproveOpportunity", Sandbox.Target);
        Assert.True(new Sandbox().WithValue(1).Send(request).RolledBack);
        request.Keep = true;
        Assert.False(new Sandbox().WithValue(1).Send(request).RolledBack);
        // The plug-in fails, and then Dataverse would not have kept anything either.
        Assert.True(new Sandbox().Send(request).RolledBack);
    }

    [Fact]
    public void An_answer_in_an_error_has_no_readable_data_for_logs_on_the_way()
    {
        Assert.Matches("^PTK1:[A-Za-z0-9_-]+$", new Sandbox().Send(Sandbox.Run("ApproveOpportunity", Sandbox.Target)).Text);
    }

    [Fact]
    public void Shows_the_line_of_a_crash_behind_the_error_the_base_class_makes_of_it()
    {
        var run = new Sandbox().Record(Sandbox.Run("ApproveOpportunity", Sandbox.Target));
        Assert.StartsWith("The operation failed", run.Error);
        Assert.Equal("System.NullReferenceException", run.Raw.Events[run.Raw.Error.At][1]);
        Assert.Equal(16, run.CrashLine);
        Assert.Equal([10, 11, 14, 15, 16], run.Lines("ApproveOpportunity.Run").Where(line => line > 9));
        Assert.Equal(["null"], run.Values("ApproveOpportunity.Run", "value"));
        Assert.Equal(["50000"], run.Values("ApproveOpportunity.Run", "limit"));
        Assert.EndsWith("ApproveOpportunity.cs", run.Raw.Methods.Single(method => method.Name == "ApproveOpportunity.Run").File);
    }

    [Fact]
    public void Names_the_services_the_way_the_code_does()
    {
        var run = new Sandbox().Record(Sandbox.Run("ApproveOpportunity", Sandbox.Target));
        Assert.Equal(["IOrganizationService"], run.Values("ApproveOpportunity.Run", "service"));
        Assert.Equal(["ITracingService"], run.Values("ApproveOpportunity.Run", "trace"));
        Assert.Equal([$"message: con_ApproveOpportunity\nstage: 30\ndepth: 1\ninputs:\n  Target: opportunity {Sandbox.Opportunity}"], run.Values("ApproveOpportunity.Run", "context"));
        Assert.DoesNotContain(run.Events("v"), entry => ((string)entry[3]).StartsWith("Run"));
    }

    [Fact]
    public void Writes_down_what_was_asked_and_answered()
    {
        var calls = new Sandbox().Record(Sandbox.Run("ApproveOpportunity", Sandbox.Target)).Events("c").ToList();
        Assert.Equal([("Retrieve", "opportunity"), ("RetrieveMultiple", "con_setting")], calls.Select(call => ((string)call[1], (string)call[2])));
        Assert.Equal($"id: {Sandbox.Opportunity}\ncolumns: name, estimatedvalue, ownerid", calls[0][3]);
        Assert.Contains("ownerid: systemuser 11111111-0000-4000-8000-000000000001 (Anna Berger)", (string)calls[0][4]);
        Assert.Equal("con_setting\n  columns: con_value\n  and\n    con_name Equal \"ApprovalLimit\"", calls[1][3]);
    }

    [Fact]
    public void A_refused_call_is_the_reason_of_the_crash()
    {
        var target = Sandbox.Target;
        target.Value = "00000000-0000-4000-8000-000000000000";
        var run = new Sandbox().Record(Sandbox.Run("ApproveOpportunity", target));
        Assert.Contains("Does Not Exist", (string)run.Events("c").Single()[5]);
        Assert.Equal(11, run.CrashLine);
    }

    [Theory]
    [InlineData("lambda", "29")]
    [InlineData("async", "42")]
    [InlineData("iterator", "14")]
    [InlineData("generic", "7")]
    [InlineData("caught", "1")]
    [InlineData("dependency", "0.1")]
    [InlineData("ref", "3")]
    public void Recording_does_not_change_what_the_code_does(string shape, string answer) => Assert.Equal($"\"{answer}\"", Shape(shape).Output("Answer"));

    [Theory]
    [InlineData("lambda", "29")]
    [InlineData("async", "42")]
    [InlineData("iterator", "14")]
    [InlineData("generic", "7")]
    [InlineData("caught", "1")]
    [InlineData("ref", "3")]
    public void Nor_in_a_release_build(string shape, string answer)
    {
        var request = Sandbox.Run("CodeShapes", new Input { Name = "Shape", Type = "String", Value = shape });
        request.Assembly = Sandbox.File("Contoso.Sales.dll", "Release");
        request.Symbols = Sandbox.File("Contoso.Sales.pdb", "Release");
        var run = new Sandbox().Record(request);
        Assert.Equal($"\"{answer}\"", run.Output("Answer"));
        Assert.NotEmpty(run.Events("l"));
    }

    [Fact]
    public void Shows_the_variables_a_lambda_shares_with_its_method()
    {
        var run = Shape("lambda");
        Assert.Contains("10", run.Values("CodeShapes.Lambda", "offset"));
        Assert.Contains("3", run.Values("CodeShapes.Lambda", "factor"));
        Assert.Contains("6", run.Values("CodeShapes.Lambda", "product"));
    }

    [Fact]
    public void Shows_the_variables_of_async_methods_and_iterators()
    {
        Assert.Contains("42", Shape("async").Values("CodeShapes.Twice", "doubled"));
        Assert.Contains("9", Shape("iterator").Values("CodeShapes.Squares", "square"));
    }

    [Fact]
    public void Follows_an_exception_the_code_has_caught_itself()
    {
        var run = Shape("caught");
        Assert.Null(run.Error);
        Assert.Contains("System.FormatException", run.Events("x").Select(entry => entry[1]));
        Assert.Equal(["-1", "0", "1"], run.Values("CodeShapes.Caught", "result"));
    }

    [Fact]
    public void Keeps_the_start_and_the_end_of_a_long_loop()
    {
        var run = Shape("loop");
        Assert.InRange(run.Raw.Events.Count, 7000, 7100);
        Assert.Single(run.Events("skip"));
        var last = run.Values("CodeShapes.Loop", "done");
        Assert.Equal(run.Output("Answer"), $"\"{last[^1]}\"");
    }

    [Fact]
    public void Shortens_a_recording_dataverse_would_not_let_through_but_keeps_the_crash()
    {
        var (_, text) = new Sandbox().Send(Sandbox.Run("CodeShapes", new Input { Name = "Shape", Type = "String", Value = "noise" }));
        Assert.InRange(text.Length, 1, 4_000_000);
        var run = new Recorded(Sandbox.Read<Recording>(text));
        Assert.Equal(1000, run.Events("t").Count(entry => ((string)entry[1]).Length > 400));
        Assert.Equal("System.NullReferenceException", run.Raw.Events[run.Raw.Error.At][1]);
        Assert.Contains("null", run.Values("CodeShapes.Noise", "nothing"));
    }

    [Fact]
    public void Ends_an_endless_loop_and_keeps_the_recording()
    {
        var methods = new List<Method>();
        var main = Weaver.Weave(Convert.FromBase64String(Sandbox.File("Contoso.Sales.dll")), Convert.FromBase64String(Sandbox.File("Contoso.Sales.pdb")), methods);
        var build = Assemblies.Load(main, []);
        var recorder = new Recorder(build, methods, TimeSpan.FromSeconds(1));
        var endless = build.GetType("Contoso.Sales.CodeShapes")!.GetMethod("Endless", BindingFlags.NonPublic | BindingFlags.Static)!;
        Exception? error = null;
        using (recorder.Start())
        {
            try { endless.Invoke(null, null); }
            catch (Exception stopped) { error = stopped.InnerException; }
        }
        Assert.IsType<TimeoutException>(error);
        Assert.NotEmpty(new Recorded(recorder.Finish([], error)).Lines("CodeShapes.Endless"));
    }

    [Fact]
    public void Reads_the_old_pdb_format_of_windows()
    {
        var path = typeof(RunTests).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>().Single(entry => entry.Key == "Polly").Value;
        var methods = new List<Method>();
        var polly = Assemblies.Load(Weaver.Weave(File.ReadAllBytes(path + ".dll"), File.ReadAllBytes(path + ".pdb"), methods), []);
        var recorder = new Recorder(polly, methods);
        var tries = 0;
        using (recorder.Start())
        {
            var handle = polly.GetType("Polly.Policy")!.GetMethods().Single(method => method.Name == "Handle" && method.GetParameters().Length == 0).MakeGenericMethod(typeof(FormatException)).Invoke(null, null);
            var retry = polly.GetTypes().SelectMany(type => type.GetMethods()).First(method => method.Name == "Retry" && !method.IsGenericMethod && method.GetParameters().Length == 2 && method.GetParameters()[1].ParameterType == typeof(int));
            var policy = retry.Invoke(null, [handle, 3])!;
            policy.GetType().GetMethod("Execute", [typeof(Action)])!.Invoke(policy, [() => { if (++tries < 3) throw new FormatException(); }]);
        }
        Assert.Equal(3, tries);
        Assert.NotEmpty(new Recorded(recorder.Finish([], null)).Lines("RetryEngine.Implementation"));
    }

    [Fact]
    public void Runs_without_a_pdb_and_then_shows_only_the_calls()
    {
        var request = Sandbox.Run("ApproveOpportunity", Sandbox.Target);
        request.Symbols = null!;
        var run = new Sandbox().WithValue(1).Record(request);
        Assert.Equal("1", run.Output("ApprovalCount"));
        Assert.Empty(run.Events("l"));
        Assert.Equal(3, run.Events("c").Count());
    }

    [Fact]
    public void Gives_the_plugin_every_type_of_input_as_the_sdk_has_it()
    {
        Input Plain(string type, string value) => new() { Name = type, Type = type, Value = value };
        var run = new Sandbox().Record(Sandbox.Run("CodeShapes",
            Plain("String", "a"), Plain("Boolean", "true"), Plain("DateTime", "2026-12-31T10:00:00Z"), Plain("Decimal", "1.5"), Plain("Float", "1.5"), Plain("Integer", "3"),
            Plain("Money", "9.99"), Plain("Picklist", "100000001"), Plain("Guid", Sandbox.Opportunity.ToString()), Sandbox.Target,
            new Input { Name = "Record", Type = "Entity", Table = "account", Items = [new Input { Name = "name", Type = "String", Value = "Contoso" }] },
            new Input { Name = "Texts", Type = "StringArray", Items = [Plain("String", "a")] },
            new Input { Name = "Shape", Type = "String", Value = "inputs" }));
        Assert.Equal("\"String:String|Boolean:Boolean|DateTime:DateTime|Decimal:Decimal|Float:Double|Integer:Int32|Money:Money|Picklist:OptionSetValue|Guid:Guid|Target:EntityReference|Record:Entity|Texts:String[]|Shape:String\"", run.Output("Answer"));
    }

    [Fact]
    public void Says_which_input_has_a_wrong_value()
    {
        var (rolledBack, text) = new Sandbox().Send(Sandbox.Run("CodeShapes", new Input { Name = "Amount", Type = "Decimal", Value = "1,5x" }));
        Assert.True(rolledBack);
        Assert.Equal("\"1,5x\" is no Decimal (Amount).", text);
    }
}
