using System;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Microsoft.Xrm.Sdk.Query;

namespace Contoso.Sales
{
    /// <summary>The ways to name a table or a column in code that the tool reads. It never runs, the tool only reads it. What ends in "x" does not exist.</summary>
    public class Names : PluginBase
    {
        const string Phone = "telephone1";

        const string Fetch = @"<fetch aggregate='true'>
            <entity name='contact'>
                <attribute name='contactid' aggregate='count' alias='people' />
                <filter><condition attribute='statecodex' operator='eq' value='{0}' /></filter>
                <link-entity name='account' from='accountid' to='parentcustomerid'>
                    <attribute name='namex' alias='company' />
                </link-entity>
            </entity>
        </fetch>";

        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var given = (Entity)context.InputParameters["Target"];
            var task = new Entity("task") { ["subject"] = "Call", ["subjectx"] = given.Contains(Phone) ? "a" : "b" };
            task.Attributes.Add("regardingobjectid", new EntityReference("accountx", given.Id));
            service.Create(task);

            var account = service.Retrieve("account", given.Id, new ColumnSet("name", "namex"));
            trace.Trace(account.GetAttributeValue<string>("revenuex"));

            var query = new QueryExpression("contact") { ColumnSet = new ColumnSet("fullname"), TopCount = 5 };
            query.ColumnSet.AddColumns("emailaddress1", "emailx");
            query.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            query.Criteria.AddFilter(LogicalOperator.Or).AddCondition("lastnamex", ConditionOperator.NotNull);
            query.AddOrder("createdonx", OrderType.Ascending);
            var link = query.AddLink("account", "parentcustomerid", "accountidx");
            link.EntityAlias = "company";
            link.Columns = new ColumnSet("name");
            link.LinkCriteria.AddCondition("statuscodex", ConditionOperator.Equal, 1);
            foreach (var person in service.RetrieveMultiple(query).Entities) person["descriptionx"] = person.GetAttributeValue<AliasedValue>("company.name");

            var counted = service.RetrieveMultiple(new FetchExpression(string.Format(Fetch, 0))).Entities.First();
            trace.Trace("{0}", counted["people"]);

            // One of two tables, so nobody can say which has to have the column.
            Entity either;
            if (context.Depth > 1) either = new Entity("task");
            else either = new Entity("phonecall");
            either["phonenumber"] = "1";

            var own = new Account { Name = "Contoso", Rating = 1 };
            service.Update(own);
        }

        static readonly string Kept = "keptx";

        const string FetchOfLink = @"<fetch><entity name='contact'>
            <filter><condition entityname='firm' attribute='linkedx' operator='eq' value='1' /><condition attribute='comparedx' operator='eq' valueof='valuex' /></filter>
            <order entityname='firm' attribute='sortedx' />
            <link-entity name='account' from='accountid' to='parentcustomerid' alias='firm'><attribute name='doublex' alias='doublex' /></link-entity>
        </entity></fetch>";

        void Queries(IOrganizationService service)
        {
            var query = new QueryExpression("contact")
            {
                Criteria = { Conditions = { new ConditionExpression("genderx", ConditionOperator.NotNull), new ConditionExpression { EntityName = "firm", AttributeName = "cityx" } } },
                Orders =
                {
                    new OrderExpression("orderx", OrderType.Ascending),
                    new OrderExpression("latex", OrderType.Ascending, null, "firm"),
                    new OrderExpression { EntityName = "firm", AttributeName = "lastx" },
                },
                LinkEntities =
                {
                    new LinkEntity("contact", "account", "parentx", "keyx", JoinOperator.Inner) { EntityAlias = "firm" },
                    new LinkEntity { LinkFromEntityName = "contact", LinkFromAttributeName = "leftx", LinkToEntityName = "account", LinkToAttributeName = "rightx" },
                },
            };
            query.Criteria.AddCondition(new ConditionExpression("birthx", ConditionOperator.NotNull));
            query.Criteria.AddCondition(new ConditionExpression("zipx", ConditionOperator.NotNull) { EntityName = "firm" });
            query.Criteria.AddCondition("firm", "phonex", ConditionOperator.NotNull);
            query.Criteria.Filters.Add(new FilterExpression { Conditions = { new ConditionExpression("innerx", ConditionOperator.NotNull) } });
            service.RetrieveMultiple(query);

            var simple = new QueryByAttribute("task");
            simple.AddAttributeValue("statex", 1);
            simple.Attributes.AddRange("ownerx", "placex");
            service.RetrieveMultiple(simple);
            service.RetrieveMultiple(new FetchExpression(FetchOfLink));

            var context = new OrganizationServiceContext(service);
            context.CreateQuery("letterx").First();
            context.CreateQuery<Account>().First(account => account.Rating > 1);
            context.CreateQuery<Gone>().First();

            // The same query for another table: nobody can say which one a column is of.
            var again = new QueryExpression("task") { ColumnSet = new ColumnSet("subject") };
            again.EntityName = "phonecall";
        }

        void Records(IOrganizationService service, Entity given)
        {
            // Hundreds of tables have these columns, and the code does not say which one is meant.
            if (given.Contains("createdon") && given.Contains("modifiedon") && given.Contains("createdby") && given.Contains("modifiedby")) given["statecode"] = null;
            if (given.Contains("ownerid") && given.Contains("versionnumber") && given.Contains("statuscode")) given["fullname"] = null;

            var person = given.ToEntity<Contact>();
            person.GetAttributeValue<string>("boundx");
            // A record behind a relationship is of another table.
            person.Company.GetAttributeValue<string>("firmx");
            Load(person).GetAttributeValue<string>("loadedx");
            Lose().GetAttributeValue<string>("name");
            // What a query calls its answer is no column, whatever the class of the record is.
            given.ToEntity<Contact>().GetAttributeValue<AliasedValue>("people");
            // Neither is this one, although no query of the code has it: the text of that one is put together.
            given.ToEntity<Contact>().GetAttributeValue<AliasedValue>("counted");

            // Records of any table stay so, whatever they share with others.
            var columns = new ColumnSet("subject");
            var any = service.Retrieve(given.LogicalName, given.Id, columns);
            service.Retrieve("account", given.Id, columns);
            var some = new Entity(given.LogicalName) { ["subcategory"] = "" };
            var copy = new Entity("contact") { Attributes = some.Attributes };
            copy.Attributes.AddRange(any.Attributes);
            any["phonenumber"] = some["telephone1"];

            service.Update(new Entity("task") { Attributes = new AttributeCollection { { "listedx", 1 }, { Kept, 2 } } });
            service.Update(new Entity("contact") { ["parentcustomerid"] = new EntityReference("account", "codex", 1) });
            service.Update(new Entity("contact") { ["parentcustomerid"] = new EntityReference("account", new KeyAttributeCollection { { "numberx", 1 } }) });

            var tasks = new Relationship("Account_Tasks");
            service.Delete("deletedx", given.Id);
            service.Associate("joinedx", given.Id, tasks, new EntityReferenceCollection());
            service.Disassociate("partedx", given.Id, tasks, new EntityReferenceCollection());
        }

        static Account Load(Contact person) => person.Company;
        static Lost Lose() => null;
    }

    [EntityLogicalName("contact")]
    public class Contact : Entity
    {
        public Contact() : base("contact") { }

        [RelationshipSchemaName("contact_customer_accounts")]
        public Account Company => GetRelatedEntity<Account>("contact_customer_accounts", null);
    }

    /// <summary>Two tables the environment does not have any more. No code names them.</summary>
    [EntityLogicalName("gonex")]
    public class Gone : Entity { }

    [EntityLogicalName("lostx")]
    public class Lost : Entity { }

    /// <summary>These two hand their names to the class above. Dataverse allows no second class for a table that a run uses.</summary>
    public class Customer : Contact
    {
        public Customer() { this["fullname"] = "Contoso"; }
    }

    public class KeyedTask : Entity
    {
        public KeyedTask() : base("task", new KeyAttributeCollection { { "subject", "Call" } }) { }
    }
}
