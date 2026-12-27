#nullable enable
using System.Globalization;
using System.Reflection;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace PluginToolkit;

/// <summary>Stands in for what Dataverse gives a plug-in. Every call goes to the helper in the environment.</summary>
sealed class RemoteServices : IServiceProvider, IOrganizationServiceFactory, IProxyTypesAssemblyProvider
{
    readonly Func<Request, Answer> ask;
    readonly IPluginExecutionContext context;
    /// <summary>What has changed something so far. The helper takes everything back, so each new call brings them along.</summary>
    readonly List<Call> done = [];
    OwnTypes? own;

    public RemoteServices(Func<Request, Answer> ask)
    {
        this.ask = ask;
        var known = (ParameterCollection)Read(Checked(ask(new Request { Do = "context" })).Response);
        var culture = CultureInfo.GetCultureInfo((string)known[Calls.Culture]);
        CultureInfo.CurrentCulture = CultureInfo.DefaultThreadCurrentCulture = culture;
        CultureInfo.CurrentUICulture = CultureInfo.DefaultThreadCurrentUICulture = culture;
        context = RemoteContext.Of(known);
    }

    public Assembly? ProxyTypesAssembly
    {
        get => own?.Build;
        set => own = value == null ? null : new OwnTypes(value);
    }

    public object? GetService(Type type) =>
        type.IsInstanceOfType(context) ? context
        : type == typeof(IOrganizationServiceFactory) ? this
        : type.FullName == "Microsoft.Xrm.Sdk.PluginTelemetry.ILogger" ? DispatchProxy.Create(type, typeof(Silent))
        // Many base classes ask for all there are, and use none of them.
        : type.IsInterface && type.Assembly == typeof(Entity).Assembly ? DispatchProxy.Create(type, typeof(Absent))
        : null;

    public IOrganizationService CreateOrganizationService(Guid? userId) => new RemoteService(request => Execute(userId, request));

    OrganizationResponse Execute(Guid? user, OrganizationRequest request)
    {
        // The code may use its objects again, so only a copy gets new ids.
        var sent = (OrganizationRequest)Read(Write(request));
        ChooseIds(sent);
        var call = new Call { UserId = user?.ToString(), Request = Write(sent) };
        lock (done)
        {
            var answer = ask(new Request { Do = "calls", Calls = [.. done, call] });
            if (answer.Error != null && answer.At < done.Count) throw new RunEndedException("The environment has changed during the run. It now refuses a call that worked before: " + answer.Error);
            var response = (OrganizationResponse)Read(Checked(answer).Response);
            if (!Calls.IsReading(sent))
            {
                KeepIds(sent, response);
                call.Request = Write(sent);
                done.Add(call);
            }
            return own == null ? response : OrEnd("The classes of your build do not fit the answer of Dataverse", () => own.Of(response));
        }
    }

    static string Write(object value) => OrEnd("Your computer cannot pass on the request", () => SdkText.Write(value));
    static object Read(string text) => OrEnd("The SDK of your project cannot read the answer of Dataverse", () => SdkText.Read(text));

    static T OrEnd<T>(string what, Func<T> work)
    {
        try { return work(); }
        catch (Exception problem) { throw new RunEndedException($"{what}: {problem.Message}"); }
    }

    static Answer Checked(Answer answer)
    {
        if (answer.End != null) throw new RunEndedException(answer.End);
        if (answer.Fault != null) throw new FaultException<OrganizationServiceFault>((OrganizationServiceFault)Read(answer.Fault), new FaultReason(answer.Error));
        return answer.Error == null ? answer : throw new InvalidPluginExecutionException(answer.Error);
    }

    /// <summary>A record that is created again with a later call has to be the same one.</summary>
    static void ChooseIds(OrganizationRequest request)
    {
        if (request is ExecuteMultipleRequest or ExecuteTransactionRequest)
            foreach (var inner in request.Parameters.Values.OfType<OrganizationRequestCollection>().SelectMany(requests => requests)) ChooseIds(inner);
        else if (request.RequestName is "Create" or "CreateMultiple")
            foreach (var record in Calls.Records(request).Where(record => record.Id == Guid.Empty))
            {
                var column = new[] { record.LogicalName + "id", "activityid" }.FirstOrDefault(name => record.Attributes.TryGetValue(name, out var value) && value is Guid);
                record.Id = column != null && (Guid)record[column] != Guid.Empty ? (Guid)record[column] : Guid.NewGuid();
                if (column != null) record[column] = record.Id;
            }
    }

    /// <summary>Dataverse chooses the id of a record that an Upsert creates. From then on, the request asks for that id.</summary>
    static void KeepIds(OrganizationRequest request, OrganizationResponse response)
    {
        switch (request, response)
        {
            case (UpsertRequest { Target: var record }, UpsertResponse upsert): Keep(record, upsert); break;
            case ({ RequestName: "UpsertMultiple" }, _):
                foreach (var (record, upsert) in ((EntityCollection)request["Targets"]).Entities.Zip((UpsertResponse[])response.Results["Results"])) Keep(record, upsert);
                break;
            case (ExecuteMultipleRequest batch, ExecuteMultipleResponse { Responses: { } answers }):
                foreach (var answer in answers.Where(answer => answer.Response != null)) KeepIds(batch.Requests[answer.RequestIndex], answer.Response);
                break;
            case (ExecuteTransactionRequest batch, ExecuteTransactionResponse { Responses: { } answers }):
                foreach (var (inner, answer) in batch.Requests.Zip(answers)) KeepIds(inner, answer);
                break;
        }
    }

    static void Keep(Entity record, UpsertResponse upsert)
    {
        if (!upsert.RecordCreated) return;
        foreach (var key in record.KeyAttributes) record[key.Key] = key.Value;
        record.KeyAttributes.Clear();
        record.Id = upsert.Target.Id;
    }
}

/// <summary>Turns the methods of the service into the requests they stand for.</summary>
sealed class RemoteService(Func<OrganizationRequest, OrganizationResponse> execute) : IOrganizationService
{
    public Guid Create(Entity entity) => (Guid)execute(new CreateRequest { Target = entity })["id"];
    public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet) => (Entity)execute(new RetrieveRequest { Target = new EntityReference(entityName, id), ColumnSet = columnSet })["Entity"];
    public void Update(Entity entity) => execute(new UpdateRequest { Target = entity });
    public void Delete(string entityName, Guid id) => execute(new DeleteRequest { Target = new EntityReference(entityName, id) });
    public OrganizationResponse Execute(OrganizationRequest request) => execute(request);
    public void Associate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) =>
        execute(new AssociateRequest { Target = new EntityReference(entityName, entityId), Relationship = relationship, RelatedEntities = relatedEntities });
    public void Disassociate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) =>
        execute(new DisassociateRequest { Target = new EntityReference(entityName, entityId), Relationship = relationship, RelatedEntities = relatedEntities });
    public EntityCollection RetrieveMultiple(QueryBase query) => (EntityCollection)execute(new RetrieveMultipleRequest { Query = query })["EntityCollection"];
}

/// <summary>The context of the environment with the interfaces the SDK of the user knows.</summary>
public class RemoteContext : DispatchProxy
{
    ParameterCollection values = [];

    internal static IPluginExecutionContext Of(ParameterCollection values)
    {
        var newest = typeof(IPluginExecutionContext).Assembly.GetExportedTypes().Where(type => type.IsInterface && typeof(IPluginExecutionContext).IsAssignableFrom(type)).MaxBy(type => type.GetInterfaces().Length)!;
        var context = Create(newest, typeof(RemoteContext));
        ((RemoteContext)context).values = values;
        return (IPluginExecutionContext)context;
    }

    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        if (values.TryGetValue(method!.Name["get_".Length..], out var value)) return value;
        return method.ReturnType == typeof(ParameterCollection) || method.ReturnType == typeof(EntityImageCollection) ? Activator.CreateInstance(method.ReturnType) : null;
    }
}

/// <summary>A log nobody reads. What the code runs inside it runs all the same.</summary>
public class Silent : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        if (args!.OfType<Func<Task>>().SingleOrDefault() is { } later) return later();
        args!.OfType<Action>().SingleOrDefault()?.Invoke();
        // Code that asks first whether the log is on runs like in Dataverse.
        return method!.ReturnType == typeof(bool) ? true : method.ReturnType == typeof(IDisposable) ? new Scope() : null;
    }

    sealed class Scope : IDisposable
    {
        public void Dispose() { }
    }
}

/// <summary>A service of Dataverse that is not there on the computer of the user.</summary>
public class Absent : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args) =>
        throw new RunEndedException($"{method!.DeclaringType!.Name} works only in Dataverse. Start a trial run without breakpoints.");
}
