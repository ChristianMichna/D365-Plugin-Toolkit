using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Contoso.Sales
{
    public class ApproveOpportunity : PluginBase
    {
        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var target = (EntityReference)context.InputParameters["Target"];
            var deal = service.Retrieve(target.LogicalName, target.Id,
                new ColumnSet("name", "estimatedvalue", "ownerid"));

            var value = deal.GetAttributeValue<Money>("estimatedvalue");
            var limit = ReadLimit(service);
            var steps = (value?.Value ?? 0) > limit ? 2 : 1;

            for (var step = 1; step <= steps; step++)
            {
                service.Create(new Entity("task")
                {
                    ["subject"] = "Approval " + step + ": " + deal["name"],
                    ["regardingobjectid"] = target
                });
            }

            trace.Trace("{0} approvals", steps);
            context.OutputParameters["ApprovalCount"] = steps;
        }

        static decimal ReadLimit(IOrganizationService service)
        {
            var query = new QueryExpression("con_setting") { ColumnSet = new ColumnSet("con_value") };
            query.Criteria.AddCondition("con_name", ConditionOperator.Equal, "ApprovalLimit");
            var found = service.RetrieveMultiple(query).Entities;
            return found.Count == 0 ? 50000m : decimal.Parse((string)found[0]["con_value"]);
        }
    }
}
