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
        request.Step = new Step { Message = message, Table = "account", Key = "accountid", Stage = stage, Images = [.. images] };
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

    [Fact]
    public void A_step_gets_its_configurations_and_the_recording_does_not_show_the_secure_one()
    {
        var request = Run("Update", 40, Change(("telephone1", "1")), After);
        request.Step.Configuration = "Ring";
        request.Step.Id = Sandbox.StepId.ToString();
        var sandbox = new Sandbox();
        var run = sandbox.Record(request);
        Assert.Equal("Ring 1", sandbox.Created.Single()["subject"]);
        Assert.EndsWith("secure configuration: (secure configuration)", (string)run.Events("t").First()[2]);
        Assert.DoesNotContain(Sandbox.Secret, System.Text.Json.JsonSerializer.Serialize(run.Raw.Events));
    }

    [Fact]
    public void A_change_Dataverse_refuses_says_so_before_the_plug_in_runs()
    {
        var (rolledBack, text) = new Sandbox().Send(Run("Update", 40, Change(("nothing", "1")), After));
        Assert.True(rolledBack);
        Assert.StartsWith("Dataverse refuses the change itself, before the plug-in runs: ", text);
    }

    [Fact]
    public void A_step_never_keeps_its_data()
    {
        var request = Run("Update", 40, Change(("telephone1", "1")), After);
        request.Keep = true;
        Assert.True(new Sandbox().Send(request).RolledBack);
    }
}
