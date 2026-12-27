#nullable enable
using Microsoft.Xrm.Sdk;
using Xunit;

namespace PluginToolkit.Tests;

/// <summary>While the window waits for a real call, a step of the helper listens along.</summary>
public class ListenTests
{
    static readonly Guid Listener = new("6f1c2a40-0000-4000-8000-0000000071e0"), Message = Guid.NewGuid(), Filter = Guid.NewGuid(), Ben = Guid.NewGuid(), Own = Guid.NewGuid();

    static Sandbox WithStep()
    {
        var sandbox = new Sandbox();
        sandbox.Rows.AddRange(
        [
            new("plugintype", Own) { ["typename"] = "PluginToolkit.Listen" },
            new("sdkmessageprocessingstepimage", Guid.NewGuid()) { ["entityalias"] = "before", ["name"] = "Before", ["imagetype"] = new OptionSetValue(0), ["attributes"] = "telephone1", ["messagepropertyname"] = "Target", ["sdkmessageprocessingstepid"] = new EntityReference("sdkmessageprocessingstep", Sandbox.StepId) },
        ]);
        var step = sandbox.Row("sdkmessageprocessingstep");
        step["name"] = "Watch";
        step["stage"] = new OptionSetValue(20);
        step["mode"] = new OptionSetValue(0);
        step["rank"] = 5;
        step["filteringattributes"] = "telephone1";
        step["configuration"] = "Call";
        step["sdkmessageid"] = new EntityReference("sdkmessage", Message);
        step["sdkmessagefilterid"] = new EntityReference("sdkmessagefilter", Filter);
        step["impersonatinguserid"] = new EntityReference("systemuser", Ben);
        return sandbox;
    }

    /// <summary>The configuration Dataverse hands to the step that listens.</summary>
    static string Start(Sandbox sandbox)
    {
        var (rolledBack, text) = sandbox.Send(new Request { Do = "listen", Step = new Step { Id = Sandbox.StepId.ToString() }, Listener = Listener.ToString() });
        Assert.False(rolledBack, text);
        return Listening(sandbox).GetAttributeValue<string>("configuration");
    }

    static Entity Listening(Sandbox sandbox) => sandbox.Rows.Single(row => row.LogicalName == "sdkmessageprocessingstep" && row.Id == Listener);

    /// <summary>The call Dataverse makes to the step that listens. It only differs in the step.</summary>
    static RealCall Heard(byte depth = 3)
    {
        var bytes = RealCallTests.Update.ToArray();
        // Field 22 is the depth, and the parent with its own comes after it.
        bytes[bytes.AsSpan().IndexOf(new byte[] { 176, 1, 3 }) + 2] = depth;
        var call = RealCall.Read(Convert.ToBase64String(bytes));
        Assert.Equal(depth, call.Depth);
        call.OwningExtension.Id = Listener;
        return call;
    }

    [Fact]
    public void It_is_registered_like_the_step_itself()
    {
        var sandbox = WithStep();
        Start(sandbox);
        var (step, listening) = (sandbox.Row("sdkmessageprocessingstep"), Listening(sandbox));
        foreach (var column in new[] { "stage", "mode", "filteringattributes", "sdkmessageid", "sdkmessagefilterid", "impersonatinguserid" }) Assert.Equal(step[column], listening[column]);
        // The step itself can change the Target.
        Assert.Equal(4, listening["rank"]);
        Assert.Equal(Own, listening.GetAttributeValue<EntityReference>("eventhandler").Id);
        var image = sandbox.Rows.Single(row => row.LogicalName == "sdkmessageprocessingstepimage" && row.GetAttributeValue<EntityReference>("sdkmessageprocessingstepid").Id == Listener);
        Assert.Equal(("before", "telephone1", "Target"), (image["entityalias"], image["attributes"], image["messagepropertyname"]));
    }

    [Fact]
    public void A_run_with_what_it_has_heard_is_the_same_as_with_what_Dataverse_has_recorded()
    {
        var sandbox = WithStep();
        sandbox.Listen(Start(sandbox), Heard());
        var note = sandbox.Row("annotation");
        Assert.Equal("plugkit_call " + Listener, note["subject"]);
        // The window reads and deletes it as the user who waits.
        Assert.Equal(Sandbox.Caller, note.GetAttributeValue<EntityReference>("ownerid").Id);
        var heard = new Sandbox().Record(RealCallTests.Run(Convert.FromBase64String((string)note["documentbody"])));
        var recorded = new Sandbox().Record(RealCallTests.Run(RealCallTests.Update));
        Assert.Null(heard.Error);
        Assert.Equal(recorded.Events("t"), heard.Events("t"));
        Assert.Equal(recorded.Values("WatchAccount.Run", "target"), heard.Values("WatchAccount.Run", "target"));
        Assert.Equal(recorded.Raw.Target.Select(column => column.Text), heard.Raw.Target.Select(column => column.Text));
    }

    [Fact]
    public void Whoever_saves_never_notices_it()
    {
        var sandbox = WithStep();
        var configuration = Start(sandbox);
        // Dataverse still calls a deleted step for a while, and nobody has deleted the one of a window that was closed.
        sandbox.Rows.Remove(Listening(sandbox));
        sandbox.Listen(configuration, Heard());
        Start(sandbox);
        sandbox.Listen("2026-12-27T10:00:00Z " + configuration.Split(' ', 2)[1], Heard());
        var large = Heard();
        ((Entity)large.InputParameters["Target"])["description"] = new string('x', 4_000_000);
        sandbox.Listen(configuration, large);
        sandbox.Listen("", Heard());
        // The note would be one plug-in too deep for Dataverse.
        sandbox.Listen(configuration, Heard(depth: 8));
        Assert.DoesNotContain(sandbox.Rows, row => row.LogicalName == "annotation");
        // Whoever administrates the environment can allow less.
        sandbox.Row("organization")["maxuploadfilesize"] = 1000;
        sandbox.Rows.Remove(Listening(sandbox));
        sandbox.Listen(Start(sandbox), Heard());
        Assert.DoesNotContain(sandbox.Rows, row => row.LogicalName == "annotation");
    }

    [Fact]
    public void It_does_not_listen_where_a_note_would_be_refused_because_that_would_end_the_change_of_the_user()
    {
        var sandbox = WithStep();
        sandbox.RefusesNotes = true;
        var (rolledBack, text) = sandbox.Send(new Request { Do = "listen", Step = new Step { Id = Sandbox.StepId.ToString() }, Listener = Listener.ToString() });
        Assert.True(rolledBack);
        Assert.Contains("not a valid file type", text);
        Assert.DoesNotContain(sandbox.Rows, row => row.Id == Listener);
    }
}
