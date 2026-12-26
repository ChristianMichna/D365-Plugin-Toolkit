#nullable enable
using Microsoft.Xrm.Sdk;
using Xunit;

namespace PluginToolkit.Tests;

public class StepTests
{
    static readonly Input Account = new() { Name = "Target", Type = "Entity", Table = "account", Value = Sandbox.Account.ToString() };

    public static Input Change(params (string Name, string? Value)[] columns) => new()
    {
        Name = "Target",
        Type = "Entity",
        Table = "account",
        Value = Sandbox.Account.ToString(),
        Items = [.. columns.Select(column => new Input { Name = column.Name, Type = "String", Value = column.Value })],
    };

    public static Request Run(string message, int stage, Input target, params Image[] images)
    {
        var request = Sandbox.Run("WatchAccount", target);
        request.Step = new Step { Message = message, Table = "account", Stage = stage, Images = [.. images] };
        return request;
    }

    public static readonly Image Before = new() { Alias = "before", Type = 0, Columns = ["name", "telephone1"] };
    static readonly Image After = new() { Alias = "after", Type = 1, Columns = ["telephone1"] };

    [Fact]
    public void Before_saving_a_step_gets_the_record_as_it_was_and_can_change_the_target()
    {
        var sandbox = new Sandbox();
        var run = sandbox.Record(Run("Update", 20, Change(("telephone1", "030 12 34"), ("fax", "1")), Before));
        Assert.Null(run.Error);
        Assert.Equal([("telephone1", "\"0301234\""), ("description", "\"Phone was 030 99\""), ("fax", null)], run.Raw.Target.Select(column => (column.Name, (string?)column.Text)));
        Assert.StartsWith("Update of account in stage 20", (string)run.Events("t").First()[2]);
        // The change itself is not saved, and the plug-in has asked for nothing.
        Assert.Equal("030 99", sandbox.Row("account")["telephone1"]);
        Assert.Empty(run.Events("c"));
    }

    [Fact]
    public void After_saving_a_step_finds_the_record_changed_without_other_plug_ins()
    {
        var sandbox = new Sandbox();
        var run = sandbox.Record(Run("Update", 40, Change(("telephone1", "030 12")), After));
        Assert.Null(run.Error);
        Assert.Equal("Call 030 12", sandbox.Created.Single()["subject"]);
        Assert.Equal(["Update CustomSync"], sandbox.Saved);
        // Images are plain records, also for a build with early-bound classes.
        Assert.Contains("Entity", run.Events("v").Where(value => (string)value[2] == "account").Select(value => (string)value[3]));
        // What the tool does around the step is no call of the plug-in.
        Assert.Equal(["Create"], run.Events("c").Select(call => (string)call[2]));
        Assert.Empty(run.Raw.Target);
    }

    [Fact]
    public void A_new_record_is_there_after_saving_and_not_before()
    {
        var sandbox = new Sandbox();
        var target = Change(("name", "Fabrikam"), ("telephone1", "1 2"));
        target.Value = null!;
        Assert.Equal(["telephone1"], sandbox.Record(Run("Create", 20, target)).Raw.Target.Select(column => column.Name));
        Assert.Empty(sandbox.Saved);

        var run = sandbox.Record(Run("Create", 40, target, After));
        Assert.Null(run.Error);
        Assert.Equal(((EntityReference)sandbox.Created.Single()["regardingobjectid"]).Id.ToString(), run.Output("id"));
    }

    [Fact]
    public void A_deleted_record_is_known_from_its_image()
    {
        var reference = new Input { Name = "Target", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() };
        var sandbox = new Sandbox();
        Assert.Equal("Contoso must stay.", sandbox.Record(Run("Delete", 20, reference, Before)).Error);
        Assert.Equal("Contoso must stay.", sandbox.Record(Run("Delete", 40, reference, Before)).Error);
        Assert.Equal(["Delete CustomSync"], sandbox.Saved);
    }

    [Theory]
    [InlineData("pass-4711")]
    [InlineData("<password>hunter2</password>", 1500)]
    [InlineData("<password>hunter2</password>", 15_000)]
    [InlineData("telephone1")]
    public void A_step_gets_its_configurations_and_the_recording_does_not_show_the_secure_one(string secret, int more = 0)
    {
        var request = Run("Update", 40, Change(("telephone1", "1")), After);
        request.Step.Configuration = "Ring";
        request.Step.Id = Sandbox.StepId.ToString();
        var sandbox = new Sandbox { Secret = secret + new string('x', more) };
        var run = sandbox.Record(request);
        Assert.Equal("Ring 1", sandbox.Created.Single()["subject"]);
        Assert.StartsWith("Update of account in stage 40, secure configuration: (secure configuration)", (string)run.Events("t").First()[2]);
        Assert.DoesNotContain(secret, run.Events("v").Select(value => (string)value[4]).Concat(run.Events("t").Select(trace => (string)trace[2])).Aggregate(string.Concat));
        // Names of the code stay what they are.
        Assert.Contains("secureConfiguration", run.Events("v").Select(value => (string)value[2]));
    }

    [Fact]
    public void A_step_runs_as_its_own_user_and_the_change_is_made_by_the_caller()
    {
        var other = Guid.NewGuid();
        var request = Run("Update", 40, Change(("telephone1", "1")), After);
        request.Step.UserId = other.ToString();
        var sandbox = new Sandbox();
        sandbox.Record(request);
        // The table and the images, the change, then the plug-in, which asks for the service of an empty id.
        Assert.Equal([null, Sandbox.Caller, other], sandbox.Users);
    }

    [Theory]
    [InlineData(10, 0, false)]
    [InlineData(20, 0, true)]
    [InlineData(40, 0, true)]
    [InlineData(40, 1, false)]
    public void A_step_knows_where_it_runs(int stage, int mode, bool isInTransaction)
    {
        var request = Run("Update", stage, Change(("telephone1", "1")), After);
        request.Step.Mode = mode;
        var trace = (string)new Sandbox().Record(request).Events("t").Last()[2];
        Assert.Equal($"{Sandbox.Account} mode {mode} in transaction {isInTransaction}", trace);
    }

    [Fact]
    public void A_change_Dataverse_refuses_says_so_before_the_plug_in_runs()
    {
        var run = new Sandbox().Record(Run("Update", 40, Change(("nothing", "1")), After));
        Assert.StartsWith("Dataverse refuses the change itself, before the plug-in runs: ", run.Error);
        Assert.Empty(run.Events("l"));
    }

    [Theory]
    [InlineData("Elastic")]
    [InlineData("Virtual")]
    public void A_change_that_cannot_be_rolled_back_is_never_made(string type)
    {
        var sandbox = new Sandbox { TableType = type };
        Assert.Contains("cannot take that back", sandbox.Record(Run("Update", 40, Change(("telephone1", "1")), After)).Error);
        Assert.Empty(sandbox.Saved);
        Assert.Null(sandbox.Record(Run("Update", 20, Change(("telephone1", "1")), Before)).Error);
    }

    [Fact]
    public void A_step_on_another_message_runs_without_its_operation()
    {
        var record = new Input { Name = "EntityMoniker", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() };
        var sandbox = new Sandbox();
        var run = sandbox.Record(Run("SetState", 40, record, Before));
        Assert.Equal("\"Contoso\"", run.Output("name"));
        Assert.Empty(sandbox.Saved);
    }

    [Fact]
    public void A_step_never_keeps_its_data()
    {
        var request = Run("Update", 40, Change(("telephone1", "1")), After);
        request.Keep = true;
        Assert.True(new Sandbox().Send(request).RolledBack);
    }
}
