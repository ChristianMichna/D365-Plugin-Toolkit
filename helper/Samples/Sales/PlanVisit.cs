using System;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Contoso.Sales
{
    /// <summary>Custom API con_PlanVisit: plans a visit for an account. Uses only tables every environment has.</summary>
    public class PlanVisit : PluginBase
    {
        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var target = (EntityReference)context.InputParameters["Account"];
            var account = service.Retrieve(target.LogicalName, target.Id, new ColumnSet("name", "createdon"));

            var visit = new Entity("task");
            visit["subject"] = "Visit " + account.GetAttributeValue<string>("name");
            visit["scheduledend"] = DateTime.UtcNow.Date.AddDays(7);
            visit["regardingobjectid"] = target;
            var id = service.Create(visit);

            var query = new QueryExpression("task") { ColumnSet = new ColumnSet("subject") };
            query.Criteria.AddCondition("regardingobjectid", ConditionOperator.Equal, target.Id);
            var open = service.RetrieveMultiple(query).Entities;
            trace.Trace("{0} open visits", open.Count);

            context.OutputParameters["Visit"] = new EntityReference("task", id);
            context.OutputParameters["Open"] = open.Count(task => task.Id != id);
        }
    }
}
