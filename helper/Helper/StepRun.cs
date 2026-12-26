using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace PluginToolkit
{
    /// <summary>
    /// What Dataverse does around a step. It takes the images, and before a step that comes after saving it really saves the change, so that
    /// the plug-in finds it in the environment. Other plug-ins stay out of that, because the registered version of this one could be among them.
    /// </summary>
    sealed class StepRun
    {
        const int AfterSaving = 40;

        public Step Step { get; }
        public Guid Record { get; private set; }
        public Guid UserId { get; }
        public EntityImageCollection Before { get; } = new EntityImageCollection();
        public EntityImageCollection After { get; } = new EntityImageCollection();
        public bool IsBeforeSaving => Step.Stage < AfterSaving;
        /// <summary>The columns of the target as Dataverse hands them over, to compare them later.</summary>
        readonly Dictionary<string, string> given;

        public StepRun(Step step, ParameterCollection inputs, ParameterCollection outputs, IPluginExecutionContext real, IOrganizationServiceFactory factory)
        {
            Step = step;
            UserId = string.IsNullOrEmpty(step.UserId) ? real.UserId : Guid.Parse(step.UserId);
            inputs.TryGetValue("Target", out var target);
            var record = target as Entity;
            Record = record?.Id ?? (target as EntityReference)?.Id ?? Guid.Empty;
            // Images show every column, whatever the user may see.
            var system = factory.CreateOrganizationService(null);
            if (Record != Guid.Empty)
            {
                if (record != null && step.Key != null) record[step.Key] = Record;
                Take(system, Before, image => image.Type != 1);
            }
            if (!IsBeforeSaving && Save(step.Message, target) is OrganizationRequest request)
            {
                request["BypassBusinessLogicExecution"] = "CustomSync";
                OrganizationResponse saved;
                try { saved = factory.CreateOrganizationService(real.UserId).Execute(request); }
                catch (Exception refused) { throw new InvalidPluginExecutionException("Dataverse refuses the change itself, before the plug-in runs: " + refused.Message, refused); }
                if (saved is CreateResponse created)
                {
                    Record = record.Id = created.id;
                    if (step.Key != null) record[step.Key] = Record;
                    outputs["id"] = Record;
                }
                if (!(request is DeleteRequest)) Take(system, After, image => image.Type != 0);
            }
            given = Columns(record);
        }

        /// <summary>Null for a message whose effect only Dataverse knows. The plug-in then runs without it.</summary>
        static OrganizationRequest Save(string message, object target)
        {
            switch (message)
            {
                case "Create" when target is Entity: return new CreateRequest { Target = Copy((Entity)target) };
                case "Update" when target is Entity: return new UpdateRequest { Target = Copy((Entity)target) };
                case "Delete" when target is EntityReference: return new DeleteRequest { Target = (EntityReference)target };
                default: return null;
            }
        }

        static Entity Copy(Entity record)
        {
            var copy = new Entity(record.LogicalName) { Id = record.Id };
            foreach (var column in record.Attributes) copy[column.Key] = column.Value;
            return copy;
        }

        void Take(IOrganizationService system, EntityImageCollection images, Func<Image, bool> isWanted)
        {
            foreach (var image in (Step.Images ?? new List<Image>()).Where(isWanted))
                images[image.Alias] = system.Retrieve(Step.Table, Record, image.Columns == null ? new ColumnSet(true) : new ColumnSet(image.Columns.ToArray()));
        }

        static Dictionary<string, string> Columns(Entity record) =>
            record?.Attributes.ToDictionary(column => column.Key, column => ValueText.Of(column.Value, ValueText.Long)) ?? new Dictionary<string, string>();

        /// <summary>What the plug-in has made of the target. After saving that has no effect any more.</summary>
        public List<Output> Changes(ParameterCollection inputs)
        {
            if (!IsBeforeSaving || !inputs.TryGetValue("Target", out var target) || !(target is Entity record)) return new List<Output>();
            var now = Columns(record);
            return now.Where(column => !given.TryGetValue(column.Key, out var before) || before != column.Value)
                .Select(column => new Output { Name = column.Key, Type = TypeName.Of(record[column.Key]?.GetType()), Text = column.Value })
                .Concat(given.Keys.Where(name => !now.ContainsKey(name)).Select(name => new Output { Name = name })).ToList();
        }

        /// <summary>The configuration only administrators see. Null when the step has none.</summary>
        public static string SecureConfiguration(Step step, IOrganizationServiceFactory factory)
        {
            if (string.IsNullOrEmpty(step?.Id)) return null;
            const string column = "sdkmessageprocessingstepsecureconfigid";
            var system = factory.CreateOrganizationService(null);
            var link = system.Retrieve("sdkmessageprocessingstep", Guid.Parse(step.Id), new ColumnSet(column)).GetAttributeValue<EntityReference>(column);
            return link == null ? null : system.Retrieve(link.LogicalName, link.Id, new ColumnSet("secureconfig")).GetAttributeValue<string>("secureconfig");
        }
    }
}
