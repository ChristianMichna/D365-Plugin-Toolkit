#nullable enable
using System.Globalization;
using System.Runtime.Serialization;
using System.Text;
using System.Xml;
using Microsoft.Xrm.Sdk;
using Xunit;

namespace PluginToolkit.Tests;

/// <summary>Runs with what Dataverse has recorded of a real call. The live contract shows that Dataverse writes it like <see cref="Written"/>.</summary>
public class RealCallTests
{
    static readonly Guid Anna = new("11111111-0000-4000-8000-000000000001"), Ben = new("11111111-0000-4000-8000-000000000003");

    static byte[] Packed(object value)
    {
        var bytes = new MemoryStream();
        using (var writer = XmlDictionaryWriter.CreateBinaryWriter(bytes)) new DataContractSerializer(value.GetType()).WriteObject(writer, value);
        return bytes.ToArray();
    }

    static byte[] Fields(params (int Number, object? Value)[] fields)
    {
        var bytes = new MemoryStream();
        void Write(int number)
        {
            for (; number > 127; number >>= 7) bytes.WriteByte((byte)(number | 128));
            bytes.WriteByte((byte)number);
        }
        foreach (var (number, value) in fields)
        {
            // Dataverse leaves out what is empty or 0.
            if (value is null or 0) continue;
            Write(number << 3 | (value is int ? 0 : 2));
            if (value is int count) Write(count);
            else
            {
                var part = value as byte[] ?? Encoding.UTF8.GetBytes(value is string or Guid ? value.ToString()! : "");
                Write(part.Length);
                bytes.Write(part);
            }
        }
        return bytes.ToArray();
    }

    /// <summary>A call the way Dataverse writes it down.</summary>
    static byte[] Written(string message, int stage, object target, Entity? before = null, Entity? after = null, byte[]? parent = null, EntityImageCollection[]? images = null) => Fields(
        (2, stage < 20 ? 0 : 1),
        (5, Guid.NewGuid()),
        (6, Packed(new EntityReference("sdkmessageprocessingstep", Sandbox.StepId) { Name = "Watch" })),
        (7, Packed(after == null ? [] : new EntityImageCollection { ["after"] = after })),
        (8, Packed(before == null ? [] : new EntityImageCollection { ["before"] = before })),
        (9, (target as Entity)?.Id ?? ((EntityReference)target).Id),
        (11, "contoso"),
        (14, Ben),
        (15, Packed(new ParameterCollection { ["from"] = "another step" })),
        (16, Packed(new ParameterCollection())),
        (17, Packed(new ParameterCollection { ["Target"] = target })),
        (18, "none"),
        (20, "account"),
        (21, message),
        (22, 3),
        (23, 2),
        (24, Anna),
        (25, new DateTime(2026, 12, 27, 13, 6, 54).ToString(CultureInfo.InvariantCulture)),
        (26, stage),
        (27, parent),
        (34, images == null ? null : Packed(images)));

    public static TheoryData<byte[]> Unreadable => new()
    {
        new byte[] { 1, 2, 3 },
        new byte[] { 0x08, 0x01 },
        Written("Update", 0, Account(Sandbox.Account, "1")),
        // Nobody has made this one.
        Fields((14, Sandbox.Caller), (17, Packed(new ParameterCollection())), (21, "Update"), (26, 20)),
    };

    internal static byte[] Update => Written("Update", 20, Account(Sandbox.Account, "030 1"), new Entity("account", Sandbox.Account) { ["telephone1"] = "030 0" }, parent: Written("Update", 30, Account(Sandbox.Account, "030 1")));

    internal static Request Run(byte[] call, string message = "Update", int stage = 20)
    {
        var request = StepTests.Run(message, stage, new Input());
        request.Inputs = [];
        request.Step.Id = Sandbox.StepId.ToString();
        request.Call = Convert.ToBase64String(call);
        return request;
    }

    static Entity Account(Guid id, string phone) => new("account", id) { ["telephone1"] = phone, ["revenue"] = new Money(12.5m), ["accountid"] = id };

    [Fact]
    public void The_plug_in_gets_exactly_what_it_got_in_the_real_call()
    {
        var sandbox = new Sandbox();
        var call = Written("Update", 20, Account(Sandbox.Account, "030 1"), new Entity("account", Sandbox.Account) { ["telephone1"] = "030 0" }, parent: Written("Update", 30, Account(Sandbox.Account, "030 1")));
        var run = sandbox.Record(Run(call));
        Assert.Null(run.Error);
        // The image is the one of then, not the record of today.
        Assert.Equal([("telephone1", "\"0301\""), ("description", "\"Phone was 030 0\"")], run.Raw.Target.Select(column => (column.Name, column.Text)));
        Assert.Equal($"{Sandbox.Account} mode 0 in transaction True, step {Sandbox.StepId}, within Update 30", run.Events("t").ElementAt(1)[2]);
        Assert.Contains("revenue: 12.5", run.Values("WatchAccount.Run", "target").First());
        // The plug-in acts for the user of the real call.
        Assert.Contains(Anna, sandbox.Users);
        Assert.Empty(sandbox.Saved);
    }

    [Fact]
    public void After_saving_the_change_is_made_again_because_a_refused_one_was_taken_back()
    {
        var sandbox = new Sandbox();
        var after = new Entity("account", Sandbox.Account) { ["telephone1"] = "030 1" };
        var update = sandbox.Record(Run(Written("Update", 40, Account(Sandbox.Account, "030 1"), after: after), stage: 40));
        Assert.Null(update.Error);
        Assert.Equal(["Update CustomSync"], sandbox.Saved);
        Assert.Equal("Call 030 1", sandbox.Created.Single()["subject"]);

        var id = Guid.NewGuid();
        var create = Run(Written("Create", 40, Account(id, "1"), after: new Entity("account", id) { ["telephone1"] = "1" }), "Create", 40);
        Assert.Null(sandbox.Record(create).Error);
        Assert.Equal(["Update CustomSync", "Create CustomSync"], sandbox.Saved);
        // Ben need not have the privilege to leave out the other plug-ins.
        Assert.DoesNotContain(Ben, sandbox.Users);
        // Now it is there, as after a real call that has gone well.
        sandbox.Rows.Add(new("account", id) { ["telephone1"] = "1" });
        Assert.Null(sandbox.Record(create).Error);
        Assert.Equal(2, sandbox.Saved.Count);
    }

    public static Request Refused => Run(Written("Update", 40, Account(Sandbox.Account, "030 1"), after: new Entity("account", Sandbox.Account) { ["telephone1"] = "030 1" }), stage: 40);

    [Fact]
    public void Every_record_of_a_message_for_several_has_its_images()
    {
        // The sample reads the first one of SetState.
        var images = new[] { "Contoso", "Fabrikam" }.Select(name => new EntityImageCollection { ["before"] = new Entity("account") { ["name"] = name } }).ToArray();
        var run = new Sandbox().Record(Run(Written("SetState", 20, Account(Sandbox.Account, "1"), images: images), "SetState"));
        Assert.Null(run.Error);
        Assert.Contains("Contoso", run.Raw.Outputs.Single().Text);
    }

    [Fact]
    public void A_deleted_record_is_deleted_only_when_it_is_still_there()
    {
        var sandbox = new Sandbox();
        var name = new Entity("account", Sandbox.Account) { ["name"] = "Contoso" };
        Assert.Equal("Contoso must stay.", sandbox.Record(Run(Written("Delete", 40, new EntityReference("account", Sandbox.Account), name), "Delete", 40)).Error);
        Assert.Equal(["Delete CustomSync"], sandbox.Saved);
        Assert.Equal("Contoso must stay.", sandbox.Record(Run(Written("Delete", 40, new EntityReference("account", Guid.NewGuid()), name), "Delete", 40)).Error);
        Assert.Single(sandbox.Saved);
    }

    [Fact]
    public void A_step_that_was_registered_anew_since_does_not_change_what_the_call_was()
    {
        var sandbox = new Sandbox();
        Assert.Null(sandbox.Record(Run(Written("Update", 40, Account(Sandbox.Account, "030 1"), after: new Entity("account", Sandbox.Account) { ["telephone1"] = "030 1" }), stage: 20)).Error);
        Assert.Equal(["Update CustomSync"], sandbox.Saved);
        var before = sandbox.Record(Run(Written("Update", 20, Account(Sandbox.Account, "030 1"), new Entity("account", Sandbox.Account)), stage: 40));
        Assert.Contains(before.Raw.Target, column => column.Name == "telephone1");
        Assert.Single(sandbox.Saved);
    }

    [Theory]
    [MemberData(nameof(Unreadable))]
    public void Something_else_is_refused(byte[] call) =>
        Assert.StartsWith("The helper cannot read what Dataverse has recorded of the call", new Sandbox().Send(Run(call)).Text);
}
