using System;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Contoso.Sales
{
    /// <summary>Every way a table or a column is named in code. It never runs, the tool only reads it. What ends in "x" does not exist.</summary>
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
    }
}
