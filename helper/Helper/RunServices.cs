using System;
using System.Reflection;
using System.Text.RegularExpressions;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace PluginToolkit
{
    /// <summary>What a plug-in asks for. The services are the real ones, every call is written down.</summary>
    sealed class RunServices : IServiceProvider, IOrganizationServiceFactory, IProxyTypesAssemblyProvider, ITracingService
    {
        readonly IServiceProvider real;
        readonly IOrganizationServiceFactory factory;
        readonly IPluginExecutionContext context;
        readonly Recorder recorder;

        public RunServices(IServiceProvider real, IPluginExecutionContext context, Recorder recorder)
        {
            this.real = real;
            factory = (IOrganizationServiceFactory)real.GetService(typeof(IOrganizationServiceFactory));
            this.context = context;
            this.recorder = recorder;
        }

        public object GetService(Type type)
        {
            if (type.IsInstanceOfType(context)) return context;
            return type == typeof(IOrganizationServiceFactory) || type == typeof(ITracingService) ? this : real.GetService(type);
        }

        public Assembly ProxyTypesAssembly
        {
            get => (factory as IProxyTypesAssemblyProvider)?.ProxyTypesAssembly;
            set { if (factory is IProxyTypesAssemblyProvider provider) provider.ProxyTypesAssembly = value; }
        }

        public IOrganizationService CreateOrganizationService(Guid? userId) =>
            // An empty id stands for the user of the plug-in, who can be another one than the user of this call.
            new RunService(factory.CreateOrganizationService(userId == Guid.Empty ? context.UserId : userId), recorder);

        public void Trace(string format, params object[] args) =>
            recorder.Trace(args == null || args.Length == 0 ? format : string.Format(System.Globalization.CultureInfo.InvariantCulture, format, args));
    }

    sealed class RunService : IOrganizationService
    {
        readonly IOrganizationService real;
        readonly Recorder recorder;

        public RunService(IOrganizationService real, Recorder recorder)
        {
            this.real = real;
            this.recorder = recorder;
        }

        public Guid Create(Entity entity) => recorder.Call("Create", entity?.LogicalName, entity, () => real.Create(entity));

        public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet) =>
            recorder.Call("Retrieve", entityName, new ParameterCollection { ["id"] = id, ["columns"] = columnSet }, () => real.Retrieve(entityName, id, columnSet));

        public void Update(Entity entity) => Call("Update", entity?.LogicalName, entity, () => real.Update(entity));

        public void Delete(string entityName, Guid id) => Call("Delete", entityName, new ParameterCollection { ["id"] = id }, () => real.Delete(entityName, id));

        public OrganizationResponse Execute(OrganizationRequest request) =>
            recorder.Call(request?.RequestName, TableOf(request), request?.Parameters, () => real.Execute(request));

        public void Associate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) =>
            Call("Associate", entityName, Link(entityId, relationship, relatedEntities), () => real.Associate(entityName, entityId, relationship, relatedEntities));

        public void Disassociate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) =>
            Call("Disassociate", entityName, Link(entityId, relationship, relatedEntities), () => real.Disassociate(entityName, entityId, relationship, relatedEntities));

        public EntityCollection RetrieveMultiple(QueryBase query) =>
            recorder.Call("RetrieveMultiple", TableOf(query), query, () => real.RetrieveMultiple(query));

        void Call(string message, string table, object request, Action work) => recorder.Call<object>(message, table, request, () => { work(); return null; });

        static ParameterCollection Link(Guid id, Relationship relationship, EntityReferenceCollection related) =>
            new ParameterCollection { ["id"] = id, ["relationship"] = relationship?.SchemaName, ["related"] = related };

        static string TableOf(QueryBase query)
        {
            if (!(query is FetchExpression fetch)) return (query as QueryExpression)?.EntityName ?? (query as QueryByAttribute)?.EntityName;
            var entity = Regex.Match(fetch.Query ?? "", "<entity\\s[^>]*?name\\s*=\\s*[\"']([^\"']+)");
            return entity.Success ? entity.Groups[1].Value : null;
        }

        static string TableOf(OrganizationRequest request) =>
            request != null && request.Parameters.TryGetValue("Target", out var target) ? (target as Entity)?.LogicalName ?? (target as EntityReference)?.LogicalName : null;
    }
}
