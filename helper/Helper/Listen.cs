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
        /// <summary>Dataverse takes files of 5 MB, unless somebody has changed that.</summary>
        const int LargestBody = 3_500_000;

        readonly string configuration;

        /// <param name="configuration">When it ends, then the id and the name of the step it listens for.</param>
        public Listen(string configuration) => this.configuration = configuration;

        public void Execute(IServiceProvider services)
        {
            try
            {
                var parts = configuration.Split(new[] { ' ' }, 3);
                if (DateTime.UtcNow > DateTime.Parse(parts[0], CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal)) return;
                var context = (IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext));
                var listener = context.OwningExtension.Id;
                var system = ((IOrganizationServiceFactory)services.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(null);
                // Dataverse calls a step for a while after it is gone.
                if (Find(system, "sdkmessageprocessingstep", "sdkmessageprocessingstepid", listener).Entities.Count == 0) return;
                var body = Convert.ToBase64String(RealCall.Write(context, new EntityReference("sdkmessageprocessingstep", Guid.Parse(parts[1])) { Name = parts[2] }));
                if (body.Length > LargestBody) return;
                var note = new Entity("annotation") { ["subject"] = "plugkit_call " + listener, ["filename"] = "call.txt", ["mimetype"] = "text/plain", ["documentbody"] = body };
                system.Execute(new CreateRequest { Target = note, ["BypassBusinessLogicExecution"] = "CustomSync,CustomAsync", ["SuppressCallbackRegistrationExpanderJob"] = true });
            }
            catch (Exception)
            {
                // The call is in the log of Dataverse as well, and nobody's change may fail because the window waits.
            }
        }

        /// <summary>Registers it for a step.</summary>
        /// <param name="listener">The id it gets, so that the window can delete it whatever happens to the answer.</param>
        public static void Start(Guid step, Guid listener, IOrganizationService service)
        {
            var like = service.Retrieve("sdkmessageprocessingstep", step, new ColumnSet("name", "rank", "stage", "mode", "filteringattributes", "sdkmessageid", "sdkmessagefilterid", "impersonatinguserid"));
            var own = new Entity("sdkmessageprocessingstep", listener)
            {
                ["name"] = "Plugin Toolkit waits for a real call",
                ["configuration"] = DateTime.UtcNow.Add(Longest).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture) + " " + step + " " + like.GetAttributeValue<string>("name"),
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
        }

        static EntityCollection Find(IOrganizationService service, string table, string column, object value, params string[] columns)
        {
            var query = new QueryExpression(table) { ColumnSet = new ColumnSet(columns) };
            query.Criteria.AddCondition(column, ConditionOperator.Equal, value);
            return service.RetrieveMultiple(query);
        }
    }
}
