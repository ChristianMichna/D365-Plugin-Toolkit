#nullable enable
using Xunit;

namespace PluginToolkit.Tests;

public class NameTests
{
    public static Names Find(string configuration, bool symbols = true)
    {
        var (rolledBack, text) = new Sandbox().Send(new Request
        {
            Do = "names",
            Assembly = Sandbox.File("Contoso.Sales.dll", configuration),
            Symbols = symbols ? Sandbox.File("Contoso.Sales.pdb", configuration) : null!,
            Dependencies = [Sandbox.File("Contoso.Pricing.dll", configuration)],
        });
        Assert.False(rolledBack);
        return Sandbox.Read<Names>(text);
    }

    static readonly Dictionary<string, string[]> Expected = new()
    {
        ["Names.Run"] =
        [
            "?.descriptionx",
            "?.phonenumber",
            "?.telephone1",
            "account",
            "account.accountid",
            "account.accountidx",
            "account.name",
            "account.namex",
            "account.ratingx",
            "account.revenuex",
            "account.statuscodex",
            "accountx",
            "contact",
            "contact.contactid",
            "contact.createdonx",
            "contact.emailaddress1",
            "contact.emailx",
            "contact.fullname",
            "contact.lastnamex",
            "contact.parentcustomerid",
            "contact.statecode",
            "contact.statecodex",
            "phonecall",
            "task",
            "task.regardingobjectid",
            "task.subject",
            "task.subjectx",
        ],
        ["Names.Queries"] =
        [
            "?.cityx",
            "?.lastx",
            "?.latex",
            "?.linkedx",
            "?.phonex",
            "?.sortedx",
            "?.subject",
            "?.zipx",
            "account",
            "account.accountid",
            "account.doublex",
            "account.keyx",
            "account.ratingx",
            "account.rightx",
            "contact",
            "contact.birthx",
            "contact.comparedx",
            "contact.genderx",
            "contact.innerx",
            "contact.leftx",
            "contact.orderx",
            "contact.parentcustomerid",
            "contact.parentx",
            "contact.valuex",
            "gonex",
            "letterx",
            "phonecall",
            "task",
            "task.ownerx",
            "task.placex",
            "task.statex",
        ],
        ["Names.Records"] =
        [
            "?.createdby",
            "?.createdon",
            "?.fullname",
            "?.modifiedby",
            "?.modifiedon",
            "?.ownerid",
            "?.phonenumber",
            "?.statecode",
            "?.statuscode",
            "?.subcategory",
            "?.subject",
            "?.telephone1",
            "?.versionnumber",
            "account",
            "account.codex",
            "account.firmx",
            "account.loadedx",
            "account.numberx",
            "contact",
            "contact.boundx",
            "contact.parentcustomerid",
            "deletedx",
            "joinedx",
            "lostx.name",
            "partedx",
            "task",
            "task.keptx",
            "task.listedx",
        ],
    };

    [Theory]
    [InlineData("Debug", "Names.Run")]
    [InlineData("Release", "Names.Run")]
    [InlineData("Debug", "Names.Queries")]
    [InlineData("Release", "Names.Queries")]
    [InlineData("Debug", "Names.Records")]
    [InlineData("Release", "Names.Records")]
    public void Knows_the_tables_and_columns_in_the_code(string configuration, string method)
    {
        var found = Find(configuration).All.Where(name => name.Method == method).Select(name => name.Kind == "table" ? name.Text : (name.Table ?? "?") + "." + name.Text);
        Assert.Equal(Expected[method], found.Distinct().Order(StringComparer.Ordinal));
    }

    [Fact]
    public void Says_where_a_name_stands()
    {
        var name = Find("Debug").All.Single(name => name.Text == "revenuex");
        var line = File.ReadLines(name.File).ElementAt(name.Line - 1);
        Assert.Contains("\"revenuex\"", line);
        Assert.Null(Find("Debug", symbols: false).All.Single(name => name.Text == "revenuex").File);
    }
}
