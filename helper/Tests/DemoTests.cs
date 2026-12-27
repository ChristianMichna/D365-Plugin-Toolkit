using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Xunit;

namespace PluginToolkit.Tests;

/// <summary>
/// The window is developed and tested with recordings of the helper (`src/adapters/fake/demo`). This keeps them true: when the format
/// changes, write them anew with UPDATE_DEMO=1.
/// </summary>
public class DemoTests
{
    static readonly JsonSerializerOptions Readable = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    static readonly Input Account = new() { Name = "Account", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() };

    [Theory]
    [InlineData("approveCrash", "ApproveOpportunity", 0)]
    [InlineData("approve", "ApproveOpportunity", 80000)]
    [InlineData("planVisit", "PlanVisit", 0)]
    public void The_demo_of_the_window_is_what_the_helper_answers(string name, string className, int value)
    {
        var sandbox = value == 0 ? new Sandbox() : new Sandbox().WithValue(value);
        var recording = sandbox.Record(Sandbox.Run(className, className == "PlanVisit" ? Account : Sandbox.Target)).Raw;
        Check($"{name}.json", Written(recording));
    }

    [Fact]
    public void The_run_after_a_correction_in_the_demo_is_what_the_helper_answers()
    {
        var request = Sandbox.Run("ApproveOpportunity", Sandbox.Target);
        request.Assembly = Sandbox.File("Contoso.Sales.dll", project: "Corrected");
        request.Symbols = Sandbox.File("Contoso.Sales.pdb", project: "Corrected");
        Check("approveCorrected.json", Written(new Sandbox().Record(request).Raw));
    }

    [Fact]
    public void The_steps_in_the_demo_are_what_the_helper_answers()
    {
        static void Step(string name, string message, Input target)
        {
            var request = StepTests.Run(message, 20, target, StepTests.Before);
            request.Step.Id = Sandbox.StepId.ToString();
            Check(name, Written(new Sandbox().Record(request).Raw));
        }
        Step("watchPhone.json", "Update", StepTests.Change(("telephone1", "030 12 34")));
        Step("watchName.json", "Update", StepTests.Change(("name", "Northwind")));
        Step("watchDelete.json", "Delete", new Input { Name = "Target", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() });
    }

    [Theory]
    [InlineData("cleanPhone.json", "telephone1", "0176 / 123-45")]
    [InlineData("cleanPhoneRefused.json", "telephone1", "0900 / 123-45")]
    [InlineData("cleanPhoneOther.json", "name", "Northwind")]
    public void A_class_without_a_step_in_the_demo_is_what_the_helper_answers(string name, string column, string value)
    {
        var request = StepTests.Run("Update", 20, StepTests.Change((column, value)));
        request.ClassName = "Contoso.Sales.CleanPhone";
        request.Step.Name = "Contoso.Sales.CleanPhone: Update of account";
        Check(name, Written(new Sandbox().Record(request).Raw));
    }

    static void Check(string name, string answer)
    {
        var file = Path.Combine(Sandbox.Here(), "../../src/adapters/fake/demo", name);
        if (Environment.GetEnvironmentVariable("UPDATE_DEMO") == "1") File.WriteAllText(file, answer);
        Assert.Equal(File.ReadAllText(file), answer);
    }

    [Fact]
    public void The_names_in_the_demo_are_what_the_helper_finds()
    {
        var names = NameTests.Find("Debug");
        // Of the class that is made for it. The others would only make the file longer.
        names.All.RemoveAll(name => !name.Method.StartsWith("Names."));
        foreach (var name in names.All) name.File = InDemo(name.File);
        var lines = names.All.Select(name => JsonSerializer.Serialize(new { kind = name.Kind, name = name.Text, table = name.Table, method = name.Method, file = name.File, line = name.Line }, Readable));
        var answer = $"{{\n\"names\": [\n{string.Join(",\n", lines)}\n]\n}}\n";
        Check("names.json", answer);
    }

    static string InDemo(string file) => Regex.Replace(file, ".*[\\\\/]", @"C:\Source\Contoso\Sales\");

    /// <summary>One event in each line and only the methods that ran, with the times, ids and dates of an imagined run in place of the ones that change.</summary>
    static string Written(Recording recording)
    {
        var time = 0;
        var calls = 0;
        foreach (var entry in recording.Events)
        {
            if ((string)entry[0] == "l") entry[3] = time++;
            if ((string)entry[0] != "c") continue;
            entry[7] = time;
            entry[8] = 41 + calls++ % 3 * 38;
            time += (int)entry[8];
        }
        recording.DurationMs = time;
        var ids = new Dictionary<string, string>();
        string Text(object value) => Regex.Replace(Regex.Replace(JsonSerializer.Serialize(value, value.GetType(), Readable),
            @"\d{4}-\d\d-\d\d UTC", "2027-01-08 UTC"),
            "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}", id => id.Value.StartsWith("6f1c2a40") || id.Value.StartsWith("1111") ? id.Value : ids.TryGetValue(id.Value, out var known) ? known : ids[id.Value] = $"c0a8{ids.Count:0000}-0000-4000-8000-000000000000");
        var used = new List<int>();
        foreach (var entry in recording.Events.Where(entry => (string)entry[0] == "e"))
        {
            var number = Convert.ToInt32(entry[2]);
            if (!used.Contains(number)) used.Add(number);
            entry[2] = used.IndexOf(number);
        }
        var methods = used.Select(number => recording.Methods[number]).Select(method => new JsonObject { ["name"] = method.Name, ["file"] = InDemo(method.File), ["lines"] = JsonSerializer.SerializeToNode(method.Lines) });
        var error = recording.Error == null ? null : new JsonObject { ["type"] = recording.Error.Type, ["message"] = recording.Error.Message, ["at"] = recording.Error.At };
        var outputs = recording.Outputs.Select(output => new JsonObject { ["name"] = output.Name, ["type"] = output.Type, ["text"] = output.Text });
        var target = recording.Target.Select(column => new JsonObject { ["name"] = column.Name, ["type"] = column.Type, ["text"] = column.Text });
        return string.Join("\n",
        [
            "{",
            $"\"durationMs\": {recording.DurationMs},",
            $"\"outputs\": [{string.Join(", ", outputs.Select(Text))}],",
            $"\"target\": [{string.Join(", ", target.Select(Text))}],",
            $"\"error\": {error?.ToJsonString(Readable) ?? "null"},",
            $"\"methods\": [\n{string.Join(",\n", methods.Select(Text))}\n],",
            $"\"events\": [\n{string.Join(",\n", recording.Events.Select(Text))}\n]",
            "}",
            "",
        ]);
    }
}
