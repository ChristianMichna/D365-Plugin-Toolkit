#nullable enable
using System.Reflection;
using System.Runtime.CompilerServices;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace PluginToolkit.Tests;

/// <summary>Calls the helper the way Dataverse does, with a few rows in memory instead of an environment.</summary>
sealed class Sandbox : IServiceProvider, IOrganizationServiceFactory, IProxyTypesAssemblyProvider, IOrganizationService
{
    /// <summary>Where Dataverse looks for early-bound classes.</summary>
    public Assembly? ProxyTypesAssembly { get; set; }

    static Sandbox() => System.Text.Encoding.RegisterProvider(System.Text.CodePagesEncodingProvider.Instance);

    static readonly string Build = Path.Combine(Here(), "../Samples/{1}/bin/{0}/net462/");
    public static readonly Guid Opportunity = new("6f1c2a40-0000-4000-8000-000000009be2");

    public static readonly Guid Account = new("6f1c2a40-0000-4000-8000-00000000acc0");

    public static readonly Guid StepId = new("6f1c2a40-0000-4000-8000-0000000057e9");
    /// <summary>The secure configuration of the step.</summary>
    public string Secret { set => Row("sdkmessageprocessingstepsecureconfig")["secureconfig"] = value; }

    readonly List<Entity> rows =
    [
        new("opportunity", Opportunity) { ["name"] = "Framework 2027", ["ownerid"] = new EntityReference("systemuser", Guid.Parse("11111111-0000-4000-8000-000000000001")) { Name = "Anna Berger" } },
        new("account", Account) { ["name"] = "Contoso", ["telephone1"] = "030 99" },
        new("sdkmessageprocessingstep", StepId) { ["sdkmessageprocessingstepsecureconfigid"] = new EntityReference("sdkmessageprocessingstepsecureconfig", StepId) },
        new("sdkmessageprocessingstepsecureconfig", StepId) { ["secureconfig"] = "pass-4711" },
        new("organization", Guid.NewGuid()) { ["maxuploadfilesize"] = 5_242_880 },
        new("con_setting", Guid.NewGuid()) { ["con_name"] = "ApprovalLimit", ["con_value"] = "50000" },
    ];
    public static readonly string Version = typeof(RunApi).Assembly.GetName().Version!.ToString();
    readonly FakeContext context = new();

    public List<Entity> Created { get; } = [];
    /// <summary>What was saved with a parameter that leaves other plug-ins out.</summary>
    public List<string> Saved { get; } = [];
    /// <summary>The users the helper and the plug-in have asked for a service of. Null is the system.</summary>
    public List<Guid?> Users { get; } = [];
    public static readonly Guid Caller = new("11111111-0000-4000-8000-000000000002");
    public static readonly Guid TheSystem = new("11111111-0000-4000-8000-000000000003");
    public string? TableType { get; set; } = "Standard";
    /// <summary>The name of a table without transactions.</summary>
    public string? Elastic { get; init; }
    /// <summary>Where the rows of a virtual table come from.</summary>
    public Guid? DataProvider { get; set; }

    /// <summary>An environment can forbid files of a kind, and a role can forbid notes.</summary>
    public bool RefusesNotes { get; set; }

    public List<Entity> Rows => rows;
    public Entity Row(string table) => rows.First(row => row.LogicalName == table);

    public Sandbox WithValue(decimal value)
    {
        rows[0]["estimatedvalue"] = new Money(value);
        return this;
    }

    public static string File(string name, string configuration = "Debug", string project = "Sales") => Convert.ToBase64String(System.IO.File.ReadAllBytes(Path.Combine(string.Format(Build, configuration, project), name)));

    public static Request Run(string className, params Input[] inputs) => new()
    {
        Do = "run",
        Assembly = File("Contoso.Sales.dll"),
        Symbols = File("Contoso.Sales.pdb"),
        Dependencies = [File("Contoso.Pricing.dll"), File("Newtonsoft.Json.dll")],
        ClassName = "Contoso.Sales." + className,
        Message = "con_" + className,
        Inputs = [.. inputs],
    };

    public static Input Target => new() { Name = "Target", Type = "EntityReference", Table = "opportunity", Value = Opportunity.ToString() };

    /// <summary>The raw answer: the text of the error, or of the output parameter when nothing is rolled back.</summary>
    public (bool RolledBack, string Text) Send(Request request)
    {
        request.Helper ??= Version;
        return Send(Pack(request));
    }

    public (bool RolledBack, string Text) Send(string packed)
    {
        context.InputParameters["Request"] = packed;
        before = rows.ConvertAll(row => new Entity(row.LogicalName, row.Id) { Attributes = [.. row.Attributes] });
        isTakenBack = false;
        try { new RunApi().Execute(this); }
        catch (Exception refused) when (refused is InvalidPluginExecutionException or FaultException)
        {
            TakeBack();
            return (true, refused.Message);
        }
        return (false, (string)context.OutputParameters["Answer"]);
    }

    List<Entity> before = [];
    /// <summary>The transaction is over although the code still runs. Dataverse then finds nothing the code has saved, and refuses to save more.</summary>
    bool isTakenBack;

    void TakeBack()
    {
        isTakenBack = true;
        rows.Clear();
        rows.AddRange(before);
    }

    /// <summary>Dataverse calls the step that listens along.</summary>
    public void Listen(string configuration, IPluginExecutionContext call)
    {
        Call = call;
        new Listen(configuration).Execute(this);
        Call = null;
    }

    /// <summary>The one Dataverse makes. Null for the Custom API.</summary>
    IPluginExecutionContext? Call { get; set; }

    static FaultException<OrganizationServiceFault> Refusal(string text) => new(new() { ErrorCode = -2147220891, Message = text }, new FaultReason(text));

    public Recorded Record(Request request)
    {
        var (_, text) = Send(request);
        return new Recorded(Read<Recording>(text));
    }

    public static T Read<T>(string text) => Wire.Read<T>(text.Replace(Wire.Mark, ""));

    public static string Pack(Request request)
    {
        var bytes = new MemoryStream();
        using (var zip = new System.IO.Compression.GZipStream(bytes, System.IO.Compression.CompressionLevel.Fastest))
            new System.Runtime.Serialization.Json.DataContractJsonSerializer(typeof(Request)).WriteObject(zip, request);
        return Convert.ToBase64String(bytes.ToArray());
    }

    public static string Here([CallerFilePath] string path = "") => Path.GetDirectoryName(path)!;

    object? IServiceProvider.GetService(Type type) => type.IsInstanceOfType(context) ? Call ?? context : type.IsInstanceOfType(this) ? this : type == typeof(IServiceEndpointNotificationService) ? System.Reflection.DispatchProxy.Create(type, typeof(Notifications)) : type.Name == "ILogger" ? System.Reflection.DispatchProxy.Create(type, typeof(Log)) : null;
    IOrganizationService IOrganizationServiceFactory.CreateOrganizationService(Guid? userId)
    {
        Users.Add(userId);
        return this;
    }

    Guid IOrganizationService.Create(Entity entity)
    {
        if (isTakenBack) throw Refusal("ISV code reduced the open transaction count.");
        if (RefusesNotes && entity.LogicalName == "annotation")
        {
            TakeBack();
            throw Refusal("The attachment is not a valid file type.");
        }
        Created.Add(entity);
        var id = entity.Id == Guid.Empty ? Guid.NewGuid() : entity.Id;
        foreach (var child in entity.RelatedEntities.Values.SelectMany(many => many.Entities)) ((IOrganizationService)this).Create(child);
        rows.Add(new(entity.LogicalName, id) { Attributes = [.. entity.Attributes] });
        return id;
    }
    /// <summary>A copy of what is asked for, so that a forgotten column shows and a later change does not. The id comes always, as in Dataverse.</summary>
    Entity IOrganizationService.Retrieve(string entityName, Guid id, ColumnSet columnSet)
    {
        var copy = new Entity(entityName, id);
        copy.Attributes.AddRange(Find(entityName, id).Attributes.Where(column => columnSet.AllColumns || columnSet.Columns.Contains(column.Key)));
        copy[entityName + "id"] = id;
        return Typed(copy);
    }

    Entity Find(string table, Guid id) =>
        rows.FirstOrDefault(row => row.LogicalName == table && row.Id == id) ?? throw Refusal($"{table} With Id = {id} Does Not Exist");

    Entity Typed(Entity row)
    {
        var own = ProxyTypesAssembly?.GetTypes().SingleOrDefault(type => type.GetCustomAttribute<EntityLogicalNameAttribute>()?.LogicalName == row.LogicalName);
        return own == null ? row : (Entity)typeof(Entity).GetMethod("ToEntity")!.MakeGenericMethod(own).Invoke(row, null)!;
    }

    EntityCollection IOrganizationService.RetrieveMultiple(QueryBase query) => new([.. rows.Where(row => row.LogicalName == ((query as QueryExpression)?.EntityName ?? ((QueryByAttribute)query).EntityName) && (query is not QueryExpression { Criteria.Conditions: [{ AttributeName: var column, Values: [Guid id] }] } || (row.GetAttributeValue<object>(column) is EntityReference other ? other.Id : row.Id) == id)).Select(Typed)]);
    void IOrganizationService.Update(Entity entity)
    {
        if (isTakenBack) throw Refusal("ISV code reduced the open transaction count.");
        if (entity.Contains("description")) throw new InvalidOperationException($"Cannot save {entity["description"]}");
        foreach (var (column, value) in entity.Attributes) Find(entity.LogicalName, entity.Id)[column] = value;
    }
    void IOrganizationService.Delete(string entityName, Guid id)
    {
        if (entityName == "annotation")
        {
            rows.Remove(Find(entityName, id));
            return;
        }
        TakeBack();
        throw Refusal("It must stay");
    }
    OrganizationResponse IOrganizationService.Execute(OrganizationRequest request)
    {
        if (request is RetrieveEntityRequest { LogicalName: var name })
        {
            if (name == "nowhere") throw new FaultException<OrganizationServiceFault>(new() { Message = "There is no nowhere" }, new FaultReason("There is no nowhere"));
            var table = new EntityMetadata { LogicalName = name, TableType = name == Elastic ? "Elastic" : TableType, DataProviderId = DataProvider };
            typeof(EntityMetadata).GetProperty("PrimaryIdAttribute")!.SetValue(table, name + "id");
            return new RetrieveEntityResponse { ["EntityMetadata"] = table };
        }
        if (request.RequestName == "WhoAmI") return new OrganizationResponse { ["UserId"] = Users.Last() ?? TheSystem };
        // The step that listens does everything as the system.
        if (Users.Last() == null && request.Parameters.TryGetValue("BypassBusinessLogicExecution", out var left))
        {
            Assert.Equal("CustomSync,CustomAsync", left);
            return Plain(request);
        }
        if (!request.Parameters.ContainsKey("BypassBusinessLogicExecution")) return Plain(request);
        // The helper itself saves for the user who makes the change.
        Assert.Equal(Caller, Users.Last());
        Saved.Add($"{request.RequestName} {request["BypassBusinessLogicExecution"]}");
        if (request is DeleteRequest) return new DeleteResponse();
        var target = (Entity)request["Target"];
        if (target.Contains("nothing")) throw new InvalidOperationException("'account' entity doesn't contain attribute with Name = 'nothing'");
        if (request is UpdateRequest)
        {
            var row = Find(target.LogicalName, target.Id);
            foreach (var (column, value) in target.Attributes) row[column] = value;
            row["modifiedby"] = Known(Caller);
            return new UpdateResponse();
        }
        Assert.NotEqual(Guid.Empty, target.Id);
        rows.Add(new(target.LogicalName, target.Id) { Attributes = [.. target.Attributes], ["ownerid"] = Known(Caller), ["creditonhold"] = false });
        return new CreateResponse { ["id"] = target.Id };
    }

    /// <summary>The requests the methods of the service stand for, and a Custom API.</summary>
    OrganizationResponse Plain(OrganizationRequest request)
    {
        IOrganizationService service = this;
        switch (request)
        {
            case UpsertRequest { Target: var record }:
                var found = rows.Find(row => row.LogicalName == record.LogicalName && (record.Id == Guid.Empty ? record.KeyAttributes.All(key => Equals(row.GetAttributeValue<object>(key.Key), key.Value)) : row.Id == record.Id));
                var id = found?.Id ?? service.Create(new Entity(record.LogicalName, record.Id) { Attributes = [.. record.Attributes, .. record.KeyAttributes.Select(key => KeyValuePair.Create(key.Key, key.Value))] });
                return new UpsertResponse { ["RecordCreated"] = found == null, ["Target"] = new EntityReference(record.LogicalName, id) };
            case { RequestName: "UpsertMultiple" }:
                return new UpsertMultipleResponse { ["Results"] = ((EntityCollection)request["Targets"]).Entities.Select(target => (UpsertResponse)Plain(new UpsertRequest { Target = target })).ToArray() };
            case CreateRequest { Target: var record }: return new CreateResponse { ["id"] = service.Create(record) };
            case RetrieveRequest { Target: var target, ColumnSet: var columns }: return new RetrieveResponse { ["Entity"] = service.Retrieve(target.LogicalName, target.Id, columns) };
            case RetrieveMultipleRequest { Query: var query }: return new RetrieveMultipleResponse { ["EntityCollection"] = service.RetrieveMultiple(query) };
            case DeleteRequest { Target: var target }: service.Delete(target.LogicalName, target.Id); break;
            case UpdateRequest { Target: var record }: service.Update(record); return new UpdateResponse();
            case ExecuteMultipleRequest { Requests: var requests }:
                var answers = new ExecuteMultipleResponseItemCollection();
                answers.AddRange(requests.Select((inner, at) => new ExecuteMultipleResponseItem { RequestIndex = at, Response = Plain(inner) }));
                return new ExecuteMultipleResponse { ["Responses"] = answers, ["IsFaulted"] = false };
        }
        if (request.RequestName == "con_Open") return new OrganizationResponse { ["Result"] = new Entity { ["anything"] = 42 } };
        Assert.Equal(("con_Rate", "good fast"), (request.RequestName, string.Join(" ", (string[])request["Words"])));
        // Only a build with a class of its own for the answer gets that one.
        var own = ProxyTypesAssembly?.GetTypes().Single(type => type.GetCustomAttribute<ResponseProxyAttribute>()?.Name == request.RequestName);
        var response = own == null ? new OrganizationResponse() : (OrganizationResponse)Activator.CreateInstance(own)!;
        response.ResponseName = request.RequestName;
        response["Stars"] = 5;
        return response;
    }

    /// <summary>Dataverse knows the name of a user when it reads a record.</summary>
    static EntityReference Known(Guid user) => new("systemuser", user) { Name = "Anna Berger" };

    void IOrganizationService.Associate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) => throw new NotSupportedException();
    void IOrganizationService.Disassociate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) => throw new NotSupportedException();

    sealed class FakeContext : IPluginExecutionContext
    {
        public int Stage => 30;
        public IPluginExecutionContext ParentContext => null!;
        public int Mode => 0;
        public int IsolationMode => 2;
        public int Depth => 1;
        public string MessageName => "plugkit_Run";
        public string PrimaryEntityName => "none";
        public Guid? RequestId => null;
        public string SecondaryEntityName => "none";
        public ParameterCollection InputParameters { get; } = [];
        public ParameterCollection OutputParameters { get; } = [];
        public ParameterCollection SharedVariables { get; } = [];
        public Guid UserId => Caller;
        public Guid InitiatingUserId => Caller;
        public Guid BusinessUnitId => Guid.Empty;
        public Guid OrganizationId => Guid.Empty;
        public string OrganizationName => "contoso";
        public Guid PrimaryEntityId => Guid.Empty;
        public EntityImageCollection PreEntityImages { get; } = [];
        public EntityImageCollection PostEntityImages { get; } = [];
        public EntityReference OwningExtension => null!;
        public Guid CorrelationId => Guid.Empty;
        public bool IsExecutingOffline => false;
        public bool IsOfflinePlayback => false;
        public bool IsInTransaction => true;
        public Guid OperationId => Guid.Empty;
        public DateTime OperationCreatedOn => DateTime.UnixEpoch;
    }
}

/// <summary>A recording with the questions a test asks.</summary>
sealed class Recorded(Recording recording)
{
    public Recording Raw => recording;
    public string? Error => recording.Error?.Message;
    public string? Output(string name) => recording.Outputs.SingleOrDefault(output => output.Name == name)?.Text;
    public IEnumerable<object[]> Events(string kind) => recording.Events.Where(entry => (string)entry[0] == kind);

    /// <summary>The lines of a method in the order they ran.</summary>
    public List<int> Lines(string method)
    {
        var frames = Frames(method);
        return Events("l").Where(entry => frames.Contains(Number(entry[1]))).Select(entry => Number(entry[2])).ToList();
    }

    /// <summary>Every value a variable had, one after the other.</summary>
    public List<string> Values(string method, string variable)
    {
        var frames = Frames(method);
        return Events("v").Where(entry => frames.Contains(Number(entry[1])) && (string)entry[2] == variable).Select(entry => (string)entry[4]).ToList();
    }

    /// <summary>The line that was running when the exception behind the error was thrown.</summary>
    public int CrashLine => Number(recording.Events.Take(recording.Error.At).Last(entry => (string)entry[0] == "l" && Equals(entry[1], recording.Events[recording.Error.At][1]))[2]);

    HashSet<int> Frames(string method) => Events("e").Where(entry => recording.Methods[Number(entry[2])].Name == method).Select(entry => Number(entry[1])).ToHashSet();
    static int Number(object value) => Convert.ToInt32(value);
}

/// <summary>The code only asks for it.</summary>
public class Notifications : System.Reflection.DispatchProxy
{
    protected override object? Invoke(System.Reflection.MethodInfo? method, object?[]? args) => throw new NotSupportedException();
}

/// <summary>Runs what it is given, as the log of Dataverse does.</summary>
public class Log : System.Reflection.DispatchProxy
{
    protected override object? Invoke(System.Reflection.MethodInfo? method, object?[]? args)
    {
        args!.OfType<Action>().SingleOrDefault()?.Invoke();
        if (method!.ReturnType == typeof(bool)) return false;
        return args!.OfType<Func<Task>>().SingleOrDefault()?.Invoke();
    }
}
