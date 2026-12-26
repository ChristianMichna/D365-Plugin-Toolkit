using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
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

        readonly IOrganizationServiceFactory factory;
        readonly Guid caller;
        readonly object target;
        /// <summary>The columns of the target as Dataverse hands them over, to compare them later. Null when the plug-in was not called.</summary>
        Dictionary<string, string> given;

        public Step Step { get; }
        /// <summary>A step for every table gets the one of its record. Null for a message without a record.</summary>
        public string Table { get; }
        string RecordTable => (target as Entity)?.LogicalName ?? (target as EntityReference)?.LogicalName;
        public Guid Record { get; private set; }
        public Guid UserId { get; }
        public EntityImageCollection Before { get; } = new EntityImageCollection();
        public EntityImageCollection After { get; } = new EntityImageCollection();
        bool IsBeforeSaving => Step.Stage < AfterSaving;

        public StepRun(Step step, ParameterCollection inputs, Guid caller, IOrganizationServiceFactory factory)
        {
            Step = step;
            this.caller = caller;
            this.factory = factory;
            UserId = string.IsNullOrEmpty(step.UserId) ? caller : Guid.Parse(step.UserId);
            // SetState calls its record so.
            target = new[] { "Target", "EntityMoniker" }.Select(name => inputs.TryGetValue(name, out var value) ? value : null).FirstOrDefault(value => value != null);
            Table = step.Table ?? RecordTable;
            Record = (target as Entity)?.Id ?? (target as EntityReference)?.Id ?? Guid.Empty;
        }

        /// <summary>Everything up to the moment Dataverse calls the plug-in.</summary>
        public void Prepare(ParameterCollection outputs)
        {
            if (RecordTable != null && RecordTable != Table) throw new InvalidPluginExecutionException("The step is for " + Table + ", but the record is one of " + RecordTable + ".");
            // Images show every column, whatever the user may see.
            var system = factory.CreateOrganizationService(null);
            var table = Table == null ? null : ((RetrieveEntityResponse)system.Execute(new RetrieveEntityRequest { LogicalName = Table, EntityFilters = EntityFilters.Entity })).EntityMetadata;
            var record = target as Entity;
            if (Record != Guid.Empty)
            {
                if (record != null && table != null) record[table.PrimaryIdAttribute] = Record;
                Take(system, Before, image => image.Type != 1);
            }
            if (!IsBeforeSaving && Save(Step.Message, target) is OrganizationRequest request)
            {
                if (table.DataProviderId != null || (table.TableType ?? "Standard") != "Standard")
                    throw new InvalidPluginExecutionException("The run would have to change the record itself, and Dataverse cannot take that back in an elastic or virtual table like " + Table + ".");
                request["BypassBusinessLogicExecution"] = "CustomSync";
                OrganizationResponse saved;
                try { saved = factory.CreateOrganizationService(caller).Execute(request); }
                catch (Exception refused) { throw new InvalidPluginExecutionException("Dataverse refuses the change itself, before the plug-in runs: " + refused.Message, refused); }
                if (saved is CreateResponse created)
                {
                    record[table.PrimaryIdAttribute] = outputs["id"] = Record = record.Id = created.id;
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
                images[image.Alias] = system.Retrieve(Table, Record, image.Columns == null ? new ColumnSet(true) : new ColumnSet(image.Columns.ToArray()));
        }

        static Dictionary<string, string> Columns(Entity record) =>
            record?.Attributes.ToDictionary(column => column.Key, column => Recorder.Quietly(() => ValueText.Of(column.Value, int.MaxValue))) ?? new Dictionary<string, string>();

        /// <summary>What the plug-in has made of the target. After saving that has no effect any more.</summary>
        public List<Output> Changes(ParameterCollection inputs)
        {
            if (given == null || !IsBeforeSaving || !inputs.TryGetValue("Target", out var target) || !(target is Entity record)) return new List<Output>();
            var now = Columns(record);
            return now.Where(column => !given.TryGetValue(column.Key, out var before) || before != column.Value)
                .Select(column => new Output { Name = column.Key, Type = TypeName.Of(record[column.Key]?.GetType()), Text = ValueText.Cut(column.Value, ValueText.Long) })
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
