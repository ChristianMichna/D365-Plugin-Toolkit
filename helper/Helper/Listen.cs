using System;
using System.Globalization;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace PluginToolkit
{
    /// <summary>
    /// Writes down what a real call of a step holds while the window waits for one, because Dataverse needs up to half a minute until the call is in
    /// its log. For that it is registered just like the step, with a note for every call. The window reads the notes and deletes them with the step.
    /// </summary>
    public sealed class Listen : IPlugin
    {
        /// <summary>The window needs not be there any more to end it.</summary>
        static readonly TimeSpan Longest = TimeSpan.FromHours(1);

        /// <summary>Dataverse ends everything when plug-ins set each other off more often than that.</summary>
        const int Deepest = 8;

        readonly string configuration;

        /// <param name="configuration">When it ends, who waits, the largest note, then the id and the name of the step it listens for.</param>
        public Listen(string configuration) => this.configuration = configuration;

        public void Execute(IServiceProvider services)
        {
            try
            {
                var parts = configuration.Split(new[] { ' ' }, 5);
                if (DateTime.UtcNow > DateTime.Parse(parts[0], CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal)) return;
                var context = (IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext));
                if (context.Depth >= Deepest) return;
                var body = Convert.ToBase64String(RealCall.Write(context, new EntityReference("sdkmessageprocessingstep", Guid.Parse(parts[3])) { Name = parts[4] }));
                if (body.Length <= int.Parse(parts[2], CultureInfo.InvariantCulture)) Note(context.OwningExtension.Id, Guid.Parse(parts[1]), body, AsSystem(services));
            }
            catch (Exception)
            {
                // The call is in the log of Dataverse as well, and nobody's change may fail because the window waits. Start has tried whatever Dataverse
                // could refuse, because that would end the change although it is caught here.
            }
        }

        /// <summary>Registers it for a step.</summary>
        /// <param name="listener">The id it gets, so that the window can delete it whatever happens to the answer.</param>
        public static void Start(Guid step, Guid listener, IServiceProvider services)
        {
            var context = (IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext));
            var service = ((IOrganizationServiceFactory)services.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(context.UserId);
            var system = AsSystem(services);
            var like = service.Retrieve("sdkmessageprocessingstep", step, new ColumnSet("name", "rank", "stage", "mode", "filteringattributes", "sdkmessageid", "sdkmessagefilterid", "impersonatinguserid"));
            var largest = system.RetrieveMultiple(new QueryExpression("organization") { ColumnSet = new ColumnSet("maxuploadfilesize") }).Entities[0].GetAttributeValue<int>("maxuploadfilesize");
            var own = new Entity("sdkmessageprocessingstep", listener)
            {
                ["name"] = "Plugin Toolkit waits for a real call",
                ["configuration"] = string.Join(" ", DateTime.UtcNow.Add(Longest).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture), context.UserId, largest.ToString(CultureInfo.InvariantCulture), step, like.GetAttributeValue<string>("name")),
                ["eventhandler"] = Find(service, "plugintype", "typename", typeof(Listen).FullName).Entities[0].ToEntityReference(),
                ["supporteddeployment"] = new OptionSetValue(0),
                ["asyncautodelete"] = like.GetAttributeValue<OptionSetValue>("mode")?.Value == 1,
                // First, because the step can change the Target.
                ["rank"] = Math.Max(0, like.GetAttributeValue<int>("rank") - 1),
            };
            foreach (var column in new[] { "stage", "mode", "filteringattributes", "sdkmessageid", "sdkmessagefilterid", "impersonatinguserid" })
                if (like.Contains(column)) own[column] = like[column];
            service.Create(own);
            foreach (var image in Find(service, "sdkmessageprocessingstepimage", "sdkmessageprocessingstepid", step, "name", "entityalias", "imagetype", "attributes", "messagepropertyname").Entities)
            {
                var copy = new Entity(image.LogicalName) { ["sdkmessageprocessingstepid"] = own.ToEntityReference() };
                foreach (var column in new[] { "name", "entityalias", "imagetype", "attributes", "messagepropertyname" })
                    if (image.Contains(column)) copy[column] = image[column];
                service.Create(copy);
            }
            // An environment that refuses this has to say so here, and the user has to be able to delete it.
            service.Delete("annotation", Note(listener, context.UserId, Convert.ToBase64String(new byte[] { 0 }), system).Value);
        }

        /// <returns>Null when nobody listens any more: Dataverse calls a step for a while after it is gone.</returns>
        static Guid? Note(Guid listener, Guid user, string body, IOrganizationService system)
        {
            var step = new QueryExpression("sdkmessageprocessingstep");
            step.Criteria.AddCondition("sdkmessageprocessingstepid", ConditionOperator.Equal, listener);
            if (((RetrieveMultipleResponse)system.Execute(Alone(new RetrieveMultipleRequest { Query = step }))).EntityCollection.Entities.Count == 0) return null;
            var note = new Entity("annotation")
            {
                ["subject"] = "plugkit_call " + listener,
                ["filename"] = "call.txt",
                ["mimetype"] = "text/plain",
                ["documentbody"] = body,
                // The window reads and deletes it as the user.
                ["ownerid"] = new EntityReference("systemuser", user),
            };
            return ((CreateResponse)system.Execute(Alone(new CreateRequest { Target = note }))).id;
        }

        /// <summary>Without other plug-ins and flows.</summary>
        static OrganizationRequest Alone(OrganizationRequest request)
        {
            request["BypassBusinessLogicExecution"] = "CustomSync,CustomAsync";
            request["SuppressCallbackRegistrationExpanderJob"] = true;
            return request;
        }

        static IOrganizationService AsSystem(IServiceProvider services) => ((IOrganizationServiceFactory)services.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(null);

        static EntityCollection Find(IOrganizationService service, string table, string column, object value, params string[] columns)
        {
            var query = new QueryExpression(table) { ColumnSet = new ColumnSet(columns) };
            query.Criteria.AddCondition(column, ConditionOperator.Equal, value);
            return service.RetrieveMultiple(query);
        }
    }
}
