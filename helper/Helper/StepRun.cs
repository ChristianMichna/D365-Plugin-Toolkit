using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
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
        /// <summary>The stages of Dataverse. In between, it saves.</summary>
        public const int InTransaction = 20, Saving = 30, AfterSaving = 40;
        /// <summary>What Dataverse fills in by itself in every table that has the column.</summary>
        static readonly string[] FilledAlways = { "modifiedby", "modifiedon" };
        static readonly string[] FilledAtFirst = { "createdby", "createdon", "ownerid", "owningbusinessunit", "owninguser", "statecode", "statuscode" };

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
        /// <summary>The id a new record has got in this run, because the change had none.</summary>
        public Guid? NewId { get; private set; }
        public Guid UserId { get; private set; }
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

        /// <summary>
        /// For a real call, which has its own images. The step may be registered in another way by now. The change is made again by the user of
        /// the tool, because not everybody may leave out the other plug-ins.
        /// </summary>
        public StepRun(IPluginExecutionContext call, Guid caller, IOrganizationServiceFactory factory)
            : this(new Step { Message = call.MessageName, Stage = call.Stage }, call.InputParameters, caller, factory) { }

        /// <summary>
        /// Brings the record to where it was when Dataverse made the call. When the plug-in has refused the change, Dataverse has taken it back.
        /// Of a change that is still there, a new record cannot be made again, nor a deleted one deleted.
        /// </summary>
        public void Repeat()
        {
            if (!IsBeforeSaving && Save(Step.Message, target) is OrganizationRequest request)
            {
                var system = factory.CreateOrganizationService(null);
                var table = Describe(system);
                if (Step.Message == "Update" || Exists(system, table) == (Step.Message == "Delete")) Make(request, table);
            }
            given = Columns(target as Entity);
        }

        /// <summary>A query, because for a Retrieve a record that is not there is an error.</summary>
        bool Exists(IOrganizationService system, EntityMetadata table)
        {
            var query = new QueryExpression(Table);
            query.Criteria.AddCondition(table.PrimaryIdAttribute, ConditionOperator.Equal, Record);
            return system.RetrieveMultiple(query).Entities.Count > 0;
        }

        EntityMetadata Describe(IOrganizationService system) => Describe(system, Table);

        public static EntityMetadata Describe(IOrganizationService system, string table) =>
            ((RetrieveEntityResponse)system.Execute(new RetrieveEntityRequest { LogicalName = table, EntityFilters = EntityFilters.Entity })).EntityMetadata;

        /// <summary>Makes the change without the other plug-ins.</summary>
        void Make(OrganizationRequest request, EntityMetadata table)
        {
            if (!IsStandard(table))
                throw new InvalidPluginExecutionException("The run would have to change the record itself, and Dataverse cannot take that back in an elastic or virtual table like " + Table + ".");
            request["BypassBusinessLogicExecution"] = "CustomSync";
            try { factory.CreateOrganizationService(caller).Execute(request); }
            catch (Exception refused) { throw new InvalidPluginExecutionException("Dataverse refuses the change itself, before the plug-in runs: " + refused.Message, refused); }
        }

        /// <summary>Everything up to the moment Dataverse calls the plug-in.</summary>
        public void Prepare(ParameterCollection outputs)
        {
            if (RecordTable != null && RecordTable != Table) throw new InvalidPluginExecutionException("The step is for " + Table + ", but the record is one of " + RecordTable + ".");
            // Images show every column, whatever the user may see.
            var system = factory.CreateOrganizationService(null);
            // Dataverse deletes as the system. Who asked for it is only in InitiatingUserId.
            if (Step.Message == "Delete" && Step.Stage >= InTransaction && string.IsNullOrEmpty(Step.UserId))
                UserId = (Guid)system.Execute(new OrganizationRequest("WhoAmI"))["UserId"];
            var table = Table == null ? null : Describe(system);
            var record = target as Entity;
            if (Record != Guid.Empty) Take(system, table, Before, image => image.Type != 1);
            var isNew = Step.Message == "Create" && record != null;
            // Dataverse chooses an id before the first step where the change has none, and puts it into the columns when the transaction begins.
            if (isNew && Record == Guid.Empty)
            {
                var isChosen = record.Attributes.TryGetValue(table.PrimaryIdAttribute, out var chosen) && chosen is Guid id && id != Guid.Empty;
                Record = record.Id = isChosen ? (Guid)chosen : Guid.NewGuid();
                if (!isChosen) NewId = Record;
            }
            if (record != null && table != null && Record != Guid.Empty && !(isNew && Step.Stage < InTransaction)) record[table.PrimaryIdAttribute] = Record;
            if (Step.Message == "Update" && Step.Stage == InTransaction && record != null && IsStandard(table))
            {
                // Dataverse already says who saves, and when.
                var saved = system.Retrieve(Table, Record, new ColumnSet(true));
                if (saved.Contains("modifiedby")) saved["modifiedby"] = new EntityReference("systemuser", caller);
                if (saved.Contains("modifiedon")) saved["modifiedon"] = DateTime.UtcNow;
                FillIn(record, saved, FilledAlways);
            }
            if (!IsBeforeSaving && Save(Step.Message, target) is OrganizationRequest request)
            {
                Make(request, table);
                if (isNew) outputs["id"] = Record;
                if (record != null)
                {
                    FillIn(record, system.Retrieve(Table, Record, new ColumnSet(true)), isNew ? FilledAlways.Concat(FilledAtFirst) : FilledAlways);
                    Take(system, table, After, image => image.Type != 0);
                }
            }
            given = Columns(record);
        }

        /// <summary>Others have no transaction, and a record in them can need more than its id to be found.</summary>
        public static bool IsStandard(EntityMetadata table) => DataProvider?.GetValue(table) == null && ((string)TableType?.GetValue(table) ?? "Standard") == "Standard";

        /// <summary>An older SDK on the computer of the user does not have them. There <see cref="Calls"/> looks as well.</summary>
        static readonly PropertyInfo DataProvider = typeof(EntityMetadata).GetProperty("DataProviderId"), TableType = typeof(EntityMetadata).GetProperty("TableType");

        static void FillIn(Entity record, Entity saved, IEnumerable<string> columns)
        {
            foreach (var column in columns.Where(column => saved.Contains(column) && !record.Contains(column)))
            {
                // A target never names the records it points to.
                record[column] = saved[column] is EntityReference other ? new EntityReference(other.LogicalName, other.Id) : saved[column];
            }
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

        void Take(IOrganizationService system, EntityMetadata table, EntityImageCollection images, Func<Image, bool> isWanted)
        {
            foreach (var image in (Step.Images ?? new List<Image>()).Where(isWanted))
            {
                var taken = images[image.Alias] = system.Retrieve(Table, Record, image.Columns == null ? new ColumnSet(true) : new ColumnSet(image.Columns.ToArray()));
                // A query always answers with the id, an image only has the columns it was registered with.
                if (image.Columns?.Contains(table.PrimaryIdAttribute) == false) taken.Attributes.Remove(table.PrimaryIdAttribute);
            }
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
