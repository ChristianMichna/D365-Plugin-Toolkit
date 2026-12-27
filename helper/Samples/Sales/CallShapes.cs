using System;
using System.Linq;
using System.Runtime.Caching;
using System.Runtime.Serialization;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.PluginTelemetry;
using Microsoft.Xrm.Sdk.Query;

namespace Contoso.Sales
{
    /// <summary>The ways a plug-in calls its environment.</summary>
    public class CallShapes : IPlugin
    {
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)provider.GetService(typeof(ITracingService));
            var service = ((IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(context.UserId);
            ((ILogger)provider.GetService(typeof(ILogger)))?.LogInformation("begins");
            Console.WriteLine("begins");

            var made = new Account { Name = "A\r\nB\u0001<&>" };
            made.Id = service.Create(made);
            var found = (Account)service.Retrieve("account", made.Id, new ColumnSet("name"));
            var isSame = found.Name == made.Name;

            var rating = (RateResponse)service.Execute(new RateRequest { Record = made.ToEntityReference(), Words = new[] { "good", "fast" } });
            var stars = rating.Stars;

            var several = new ExecuteMultipleRequest { Requests = new OrganizationRequestCollection(), Settings = new ExecuteMultipleSettings { ReturnResponses = true } };
            several.Requests.Add(new CreateRequest { Target = new Entity("task") { ["subject"] = "Call", ["regardingobjectid"] = made.ToEntityReference() } });
            var answers = ((ExecuteMultipleResponse)service.Execute(several)).Responses;
            var task = ((CreateResponse)answers[0].Response).id;
            var subject = service.Retrieve("task", task, new ColumnSet("subject"))["subject"];

            made.Name = "Renamed";
            service.Execute(new UpdateRequest { Target = made });
            var renamed = service.RetrieveMultiple(new QueryExpression("account") { ColumnSet = new ColumnSet("name") }).Entities.Cast<Account>().Last().Name;

            try { service.Delete("account", made.Id); }
            catch (FaultException<OrganizationServiceFault> refused) { trace.Trace("{0}: {1}", refused.Detail.ErrorCode, refused.Message); }
            MemoryCache.Default.Set("stars", stars, DateTimeOffset.Now.AddMinutes(1));
            trace.Trace("{0} {1} {2} {3}", isSame, stars, subject, renamed);
        }
    }

    /// <summary>A Custom API the way the generator of Microsoft writes it.</summary>
    [DataContract(Namespace = "http://schemas.microsoft.com/xrm/2011/con/")]
    [RequestProxy("con_Rate")]
    public class RateRequest : OrganizationRequest
    {
        public RateRequest() { RequestName = "con_Rate"; }

        public EntityReference Record
        {
            get { return (EntityReference)Parameters["Record"]; }
            set { Parameters["Record"] = value; }
        }

        public string[] Words
        {
            get { return (string[])Parameters["Words"]; }
            set { Parameters["Words"] = value; }
        }
    }

    [DataContract(Namespace = "http://schemas.microsoft.com/xrm/2011/con/")]
    [ResponseProxy("con_Rate")]
    public class RateResponse : OrganizationResponse
    {
        public int Stars { get { return (int)Results["Stars"]; } }
    }
}
