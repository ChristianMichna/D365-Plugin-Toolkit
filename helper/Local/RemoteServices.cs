#nullable enable
using System.Reflection;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace PluginToolkit;

/// <summary>Stands in for what Dataverse gives a plug-in. Every call goes to the helper in the environment.</summary>
sealed class RemoteServices(Func<Request, Answer> ask) : IServiceProvider, IOrganizationServiceFactory, IProxyTypesAssemblyProvider
{
    readonly IPluginExecutionContext context = RemoteContext.Of((ParameterCollection)SdkText.Read(Checked(ask(new Request { Do = "context" })).Response));
    /// <summary>What has changed something so far. The helper takes everything back, so each new call brings them along.</summary>
    readonly List<Call> done = [];

    public Assembly? ProxyTypesAssembly { get; set; }

    public object? GetService(Type type) =>
        type.IsInstanceOfType(context) ? context
        : type == typeof(IOrganizationServiceFactory) ? this
        : type.FullName == "Microsoft.Xrm.Sdk.PluginTelemetry.ILogger" ? DispatchProxy.Create(type, typeof(Silent))
        : null;

    public IOrganizationService CreateOrganizationService(Guid? userId) => new RemoteService(request => Execute(userId, request));

    OrganizationResponse Execute(Guid? user, OrganizationRequest request)
    {
        // The code may use its objects again, so only a copy gets new ids.
        var sent = (OrganizationRequest)SdkText.Read(SdkText.Write(request));
        ChooseIds(sent);
        var call = new Call { UserId = user?.ToString(), Request = SdkText.Write(sent) };
        lock (done)
        {
            var answer = ask(new Request { Do = "calls", Calls = [.. done, call] });
            if (answer.Error != null && answer.At < done.Count) throw new InvalidPluginExecutionException("The environment has changed during the run. It now refuses a call that worked before: " + answer.Error);
            Checked(answer);
            if (!IsReading(sent.RequestName)) done.Add(call);
            return OwnTypes.Of((OrganizationResponse)SdkText.Read(answer.Response), ProxyTypesAssembly);
        }
    }

    static Answer Checked(Answer answer)
    {
        if (answer.Fault != null) throw new FaultException<OrganizationServiceFault>((OrganizationServiceFault)SdkText.Read(answer.Fault), new FaultReason(answer.Error));
        return answer.Error == null ? answer : throw new InvalidPluginExecutionException(answer.Error);
    }

    static bool IsReading(string message) => message.StartsWith("Retrieve", StringComparison.Ordinal) || message == "WhoAmI";

    /// <summary>A record that is created again with a later call has to be the same one.</summary>
    static void ChooseIds(OrganizationRequest request)
    {
        foreach (var record in request.Parameters.Values.SelectMany(value => value switch
        {
            Entity one when request.RequestName == "Create" => [one],
            EntityCollection many when request.RequestName == "CreateMultiple" => many.Entities,
            _ => Enumerable.Empty<Entity>(),
        }))
            if (record.Id == Guid.Empty && !record.Attributes.Any(column => column.Value is Guid && (column.Key == record.LogicalName + "id" || column.Key == "activityid"))) record.Id = Guid.NewGuid();
        foreach (var inner in request.Parameters.Values.OfType<OrganizationRequestCollection>().SelectMany(requests => requests)) ChooseIds(inner);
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

/// <summary>A log nobody reads.</summary>
public class Silent : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args) =>
        method!.ReturnType.IsValueType && method.ReturnType != typeof(void) ? Activator.CreateInstance(method.ReturnType) : null;
}
