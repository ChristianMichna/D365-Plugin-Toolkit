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
    public void An_image_for_both_moments_is_there_before_and_after_saving()
    {
        var sandbox = new Sandbox();
        var change = Change(("telephone1", "030 12"));
        var before = sandbox.Record(Run("Update", 20, change, new Image { Alias = "before", Type = 2 }));
        Assert.Contains(("description", "\"Phone was 030 99\""), before.Raw.Target.Select(column => (column.Name, column.Text)));
        Assert.Null(sandbox.Record(Run("Update", 40, change, new Image { Alias = "after", Type = 2 })).Error);
        Assert.Equal("Call 030 12", sandbox.Created.Single()["subject"]);
    }

    [Fact]
    public void After_saving_the_image_from_before_still_has_the_old_values_of_its_columns()
    {
        var sandbox = new Sandbox();
        var before = new Image { Alias = "before", Type = 0, Columns = ["telephone1"] };
        var run = sandbox.Record(Run("Update", 40, Change(("telephone1", "030 12")), before, After));
        Assert.Equal([$"account {Sandbox.Account}\n  telephone1: \"030 99\""], run.Values("WatchAccount.Run", "before"));
        Assert.Equal(("Call 030 12", "Phone was 030 99"), (sandbox.Created.Single()["subject"], sandbox.Created.Single()["description"]));
    }

    [Fact]
    public void A_record_of_another_table_is_refused()
    {
        var target = Change(("telephone1", "1"));
        target.Table = "contact";
        Assert.Equal("The step is for account, but the record is one of contact.", new Sandbox().Record(Run("Update", 20, target)).Error);
    }

    [Fact]
    public void A_new_record_is_there_after_saving_and_not_before()
    {
        var sandbox = new Sandbox();
        var target = Change(("name", "Fabrikam"), ("telephone1", "1 2"));
        target.Value = null!;
        var before = sandbox.Record(Run("Create", 20, target));
        Assert.Equal(["telephone1"], before.Raw.Target.Select(column => column.Name));
        Assert.Empty(sandbox.Saved);
        // Dataverse has already chosen the id.
        Assert.Contains($"accountid: {Guid.Parse(before.Raw.NewId)}", before.Values("WatchAccount.Run", "target").Last());
        Assert.DoesNotContain("accountid", sandbox.Record(Run("Create", 10, target)).Values("WatchAccount.Run", "target").Last());

        var run = sandbox.Record(Run("Create", 40, target, After));
        Assert.Null(run.Error);
        Assert.Equal(((EntityReference)sandbox.Created.Single()["regardingobjectid"]).Id.ToString(), run.Output("id"));
        Assert.Contains($"accountid: {run.Output("id")}", run.Values("WatchAccount.Run", "target").Last());
    }

    [Fact]
    public void In_the_transaction_a_change_already_says_who_makes_it_and_when()
    {
        string Given(int stage, bool isTracked, string type = "Standard")
        {
            var sandbox = new Sandbox { TableType = type };
            if (isTracked)
            {
                sandbox.Row("account")["modifiedby"] = new EntityReference("systemuser", Sandbox.TheSystem);
                sandbox.Row("account")["modifiedon"] = new DateTime(2020, 1, 31, 0, 0, 0, DateTimeKind.Utc);
            }
            var run = sandbox.Record(Run("Update", stage, Change(("telephone1", "1"))));
            // It is no work of the plug-in.
            Assert.DoesNotContain(run.Raw.Target, column => column.Name.StartsWith("modified"));
            return run.Values("WatchAccount.Run", "target").First();
        }
        Assert.Contains($"modifiedby: systemuser {Sandbox.Caller}", Given(20, true));
        Assert.Contains($"modifiedon: {DateTime.UtcNow:yyyy}", Given(20, true));
        Assert.DoesNotContain("modified", Given(10, true));
        // Not every table has the columns.
        Assert.DoesNotContain("modified", Given(20, false));
        // An elastic record may not be found by its id alone.
        Assert.DoesNotContain("modified", Given(20, true, "Elastic"));
    }

    [Fact]
    public void An_empty_id_is_no_id()
    {
        var target = Change(("telephone1", "1"));
        target.Value = null!;
        target.Items.Add(new Input { Name = "accountid", Type = "Guid", Value = Guid.Empty.ToString() });
        Assert.Matches("^account (?!0{8})", new Sandbox().Record(Run("Create", 20, target)).Values("WatchAccount.Run", "target").First());
    }

    [Theory]
    [InlineData(10)]
    [InlineData(20)]
    [InlineData(40)]
    public void A_new_record_has_the_id_the_user_has_chosen(int stage)
    {
        var chosen = Guid.NewGuid().ToString();
        var target = Change(("telephone1", "1"));
        target.Value = null!;
        target.Items.Add(new Input { Name = "accountid", Type = "Guid", Value = chosen });
        var sandbox = new Sandbox();
        var run = sandbox.Record(Run("Create", stage, target, After));
        Assert.StartsWith($"account {chosen}\n", run.Values("WatchAccount.Run", "target").First());
        Assert.Contains($"accountid: {chosen}", run.Values("WatchAccount.Run", "target").First());
        Assert.Null(run.Raw.NewId);
        if (stage == 40) Assert.Equal((chosen, chosen), (run.Output("id"), ((EntityReference)sandbox.Created.Single()["regardingobjectid"]).Id.ToString()));
    }

    [Theory]
    [InlineData("Update", "modifiedby")]
    [InlineData("Create", "ownerid")]
    public void After_saving_the_target_has_what_Dataverse_has_filled_in_and_names_no_user(string message, string column)
    {
        var target = Change(("telephone1", "1"));
        if (message == "Create") target.Value = null!;
        var sandbox = new Sandbox();
        sandbox.Row("account")["ownerid"] = new EntityReference("systemuser", Sandbox.Caller);
        var given = sandbox.Record(Run(message, 40, target, After)).Values("WatchAccount.Run", "target").First();
        Assert.Contains($"{column}: systemuser {Sandbox.Caller}", given);
        Assert.DoesNotContain("Anna Berger", given);
        // What the change itself sets stays, even where Dataverse has saved something else.
        target.Items.Add(new Input { Name = column, Type = "String", Value = "mine" });
        Assert.Contains($"{column}: \"mine\"", sandbox.Record(Run(message, 40, target, After)).Values("WatchAccount.Run", "target").First());
        // A change does not hand over an owner that stays.
        Assert.Equal(message == "Create", given.Contains("ownerid"));
        // What the table fills in by itself is only known to Dataverse.
        Assert.DoesNotContain("creditonhold", given);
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
    [InlineData("pass-4711\n")]
    public void A_step_gets_its_configurations_and_the_recording_does_not_show_the_secure_one(string secret, int more = 0)
    {
        var request = Run("Update", 40, Change(("telephone1", "1")), After);
        request.Step.Configuration = "Ring";
        request.Step.Id = Sandbox.StepId.ToString();
        var sandbox = new Sandbox { Secret = secret + new string('x', more) };
        var run = sandbox.Record(request);
        Assert.Equal("Ring 1", sandbox.Created.Single()["subject"]);
        Assert.StartsWith("Update of account in stage 40, secure configuration: (secure configuration)", (string)run.Events("t").First()[2]);
        Assert.DoesNotContain(secret.Trim(), run.Events("v").Select(value => (string)value[4]).Concat(run.Events("t").Select(trace => (string)trace[2])).Aggregate(string.Concat));
        // Names of the code stay what they are.
        Assert.Contains("secureConfiguration", run.Events("v").Select(value => (string)value[2]));
    }

    [Fact]
    public void The_secure_configuration_is_hidden_wherever_the_plug_in_puts_it()
    {
        var request = Run("Update", 20, Change(("telephone1", "1")));
        request.Step.Configuration = "Show";
        request.Step.Id = Sandbox.StepId.ToString();
        var sandbox = new Sandbox { Secret = "pass-4711" };
        sandbox.Row("account")["name"] = "pass-4711 Ltd";
        var run = sandbox.Record(request);
        Assert.Equal("Refused: (secure configuration)", run.Error);
        Assert.Equal("\"It is (secure configuration)\"", run.Output("shown"));
        Assert.Equal("\"It is (secure configuration)\"", run.Raw.Target.Single(column => column.Name == "description").Text);
        Assert.Equal("Refused: (secure configuration)", run.Events("x").Last()[3]);
        var calls = run.Events("c").ToList();
        Assert.Equal(["Create", "Retrieve", "Update"], calls.Select(call => (string)call[2]));
        Assert.Contains("It is (secure configuration)", (string)calls[0][4]);
        Assert.Contains("(secure configuration) Ltd", (string)calls[1][5]);
        Assert.Contains("Cannot save It is (secure configuration)", (string)calls[2][6]);
        Assert.DoesNotContain("pass-4711", run.Raw.Events.SelectMany(entry => entry).OfType<string>().Aggregate(string.Concat));
    }

    [Fact]
    public void A_record_that_is_not_there_is_no_change_of_the_target()
    {
        var target = Change(("telephone1", "1"));
        target.Value = Guid.NewGuid().ToString();
        var run = new Sandbox().Record(Run("Update", 20, target, Before));
        Assert.Contains("Does Not Exist", run.Error);
        Assert.Empty(run.Raw.Target);
    }

    [Fact]
    public void A_step_that_is_gone_says_so_in_the_recording()
    {
        var request = Run("Update", 20, Change(("telephone1", "1")));
        request.Step.Id = Guid.NewGuid().ToString();
        Assert.Contains("Does Not Exist", new Sandbox().Record(request).Error);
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

    [Fact]
    public void In_the_transaction_only_a_delete_runs_as_the_system()
    {
        var reference = new Input { Name = "Target", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() };
        Guid? UserOf(int stage, string? stepUser = null, string message = "Delete")
        {
            var sandbox = new Sandbox();
            var request = Run(message, stage, message == "Delete" ? reference : Change(("telephone1", "1")), Before, After);
            request.Step.UserId = stepUser!;
            sandbox.Record(request);
            return sandbox.Users.Last();
        }
        Assert.Equal((Sandbox.Caller, Sandbox.TheSystem, Sandbox.TheSystem), (UserOf(10), UserOf(20), UserOf(40)));
        Assert.Equal((Sandbox.Caller, Sandbox.Caller), (UserOf(20, message: "Update"), UserOf(40, message: "Update")));
        Assert.Equal(Sandbox.Opportunity, UserOf(40, Sandbox.Opportunity.ToString()));
    }

    [Fact]
    public void An_image_has_the_id_column_when_it_is_registered_with_it_or_with_every_column()
    {
        foreach (var columns in new List<string>?[] { null, ["telephone1", "accountid"] })
        {
            var run = new Sandbox().Record(Run("Update", 40, Change(("telephone1", "1")), new Image { Alias = "after", Type = 1, Columns = columns! }));
            Assert.Contains($"accountid: {Sandbox.Account}", run.Values("WatchAccount.Run", "account").Single());
        }
    }

    [Theory]
    [InlineData(10, 0, false, " ")]
    [InlineData(20, 0, true, "Update 30")]
    [InlineData(40, 0, true, "Update 30")]
    [InlineData(40, 1, false, "Update 30")]
    public void A_step_knows_where_it_runs(int stage, int mode, bool isInTransaction, string operation)
    {
        var request = Run("Update", stage, Change(("telephone1", "1")), After);
        request.Step.Mode = mode;
        request.Step.Id = Sandbox.StepId.ToString();
        var trace = (string)new Sandbox().Record(request).Events("t").Last()[2];
        Assert.Equal($"{Sandbox.Account} mode {mode} in transaction {isInTransaction}, step {Sandbox.StepId}, within {operation}", trace);
    }

    [Fact]
    public void A_change_Dataverse_refuses_says_so_before_the_plug_in_runs()
    {
        var run = new Sandbox().Record(Run("Update", 40, Change(("nothing", "1")), After));
        Assert.StartsWith("Dataverse refuses the change itself, before the plug-in runs: ", run.Error);
        Assert.Empty(run.Events("l"));
    }

    [Theory]
    [InlineData("Elastic", false)]
    [InlineData("Virtual", false)]
    [InlineData(null, true)]
    public void A_change_that_cannot_be_rolled_back_is_never_made(string? type, bool hasProvider)
    {
        var sandbox = new Sandbox { TableType = type, DataProvider = hasProvider ? Guid.NewGuid() : null };
        Assert.Contains("cannot take that back", sandbox.Record(Run("Update", 40, Change(("telephone1", "1")), After)).Error);
        Assert.Empty(sandbox.Saved);
        Assert.Null(sandbox.Record(Run("Update", 20, Change(("telephone1", "1")), Before)).Error);
    }

    [Theory]
    [InlineData("account")]
    // Registered for every table: the record says which one it is.
    [InlineData(null)]
    public void A_step_on_another_message_runs_without_its_operation(string? table)
    {
        var record = new Input { Name = "EntityMoniker", Type = "EntityReference", Table = "account", Value = Sandbox.Account.ToString() };
        var sandbox = new Sandbox();
        var request = Run("SetState", 40, record, Before);
        request.Step.Table = table!;
        var run = sandbox.Record(request);
        Assert.Equal("\"Contoso\"", run.Output("name"));
        Assert.StartsWith("SetState of account in stage 40", (string)run.Events("t").First()[2]);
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
