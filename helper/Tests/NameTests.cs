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

    static IEnumerable<string> Written(Names names) => names.All.Where(name => name.Method == "Names.Run").Select(name => name.Kind == "table" ? name.Text : (name.Table ?? "?") + "." + name.Text);

    [Theory]
    [InlineData("Debug")]
    [InlineData("Release")]
    public void Knows_the_tables_and_columns_in_the_code(string configuration)
    {
        string[] expected =
            [
                "?.phonenumber", "?.telephone1",
                "account", "account.accountid", "account.accountidx", "account.name", "account.namex", "account.ratingx", "account.revenuex", "account.statuscodex",
                "accountx",
                "contact", "contact.contactid", "contact.createdonx", "contact.emailaddress1", "contact.emailx", "contact.fullname", "contact.lastnamex",
                "contact.parentcustomerid", "contact.statecode", "contact.statecodex",
                "phonecall",
                "task", "task.regardingobjectid", "task.subject", "task.subjectx",
                "?.descriptionx", "?.people",
            ];
        Assert.Equal(expected.Order(StringComparer.Ordinal), Written(Find(configuration)).Distinct().Order(StringComparer.Ordinal));
    }

    [Fact]
    public void Says_where_a_name_stands()
    {
        var name = Find("Debug").All.Single(name => name.Text == "revenuex");
        var line = File.ReadLines(name.File).ElementAt(name.Line - 1);
        Assert.Contains("\"revenuex\"", line);
        Assert.Null(Find("Debug", symbols: false).All.Single(name => name.Text == "revenuex").File);
    }

    [Fact]
    public void Knows_what_a_query_calls_its_answers() => Assert.Equal(["company", "people"], Find("Debug").Aliases.Order());
}
