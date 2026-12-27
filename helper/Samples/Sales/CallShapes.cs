using System;
using System.Linq;
using System.Runtime.Caching;
using System.Runtime.Serialization;
using System.ServiceModel;
using System.Text;
using System.Threading.Tasks;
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
            var log = (ILogger)provider.GetService(typeof(ILogger));
            log.LogInformation("begins");
            using (log.BeginScope("scope")) trace.Trace("the log is {0}", log.IsEnabled(LogLevel.Information) ? "on" : "off");
            log.Execute("inside", () => trace.Trace("inside the log"));
            log.ExecuteAsync("inside", () => Task.Run(() => trace.Trace("inside the log, later"))).Wait();
            Console.WriteLine("begins");

            var made = new Account { Name = "A\r\nB\u0001<&>" };
            made.Id = service.Create(made);
            var found = (Account)service.Retrieve("account", made.Id, new ColumnSet("name"));
            var isSame = found.Name == made.Name;

            var rating = (RateResponse)service.Execute(new RateRequest { Record = made.ToEntityReference(), Words = new[] { "good", "fast" } });
            var stars = rating.Stars;

            // Of no table, the way a Custom API answers with an open type.
            var open = (Entity)service.Execute(new OrganizationRequest("con_Open")).Results["Result"];
            trace.Trace("{0}", open["anything"]);

            var several = new ExecuteMultipleRequest { Requests = new OrganizationRequestCollection(), Settings = new ExecuteMultipleSettings { ReturnResponses = true } };
            several.Requests.Add(new CreateRequest { Target = new Entity("task") { ["subject"] = "Call", ["regardingobjectid"] = made.ToEntityReference() } });
            var answers = ((ExecuteMultipleResponse)service.Execute(several)).Responses;
            var task = ((CreateResponse)answers[0].Response).id;
            var subject = service.Retrieve("task", task, new ColumnSet("subject"))["subject"];

            made.Name = "Renamed";
            service.Execute(new UpdateRequest { Target = made });
            var renamed = service.RetrieveMultiple(new QueryExpression("account") { ColumnSet = new ColumnSet("name") }).Entities.Cast<Account>().Last().Name;

            var key = new UpsertRequest { Target = new Entity("account", "accountnumber", "4711") { ["name"] = "By key" } };
            var kept = ((UpsertResponse)service.Execute(key)).Target;
            var byKey = service.Retrieve("account", kept.Id, new ColumnSet("name", "accountnumber"));
            var isThere = !((UpsertResponse)service.Execute(key)).RecordCreated;

            var batch = new ExecuteMultipleRequest { Requests = new OrganizationRequestCollection(), Settings = new ExecuteMultipleSettings { ReturnResponses = true } };
            batch.Requests.Add(new UpsertRequest { Target = new Entity("account", "accountnumber", "4712") { ["name"] = "In a batch" } });
            var inBatch = ((UpsertResponse)((ExecuteMultipleResponse)service.Execute(batch)).Responses[0].Response).Target;
            var many = new EntityCollection(new[] { new Entity("account", "accountnumber", "4713") { ["name"] = "One of many" } }) { EntityName = "account" };
            // Without its class, which older SDKs do not have.
            var ofMany = ((UpsertResponse[])service.Execute(new OrganizationRequest("UpsertMultiple") { ["Targets"] = many }).Results["Results"])[0].Target;
            trace.Trace("{0}, {1}", service.Retrieve("account", inBatch.Id, new ColumnSet("name"))["name"], service.Retrieve("account", ofMany.Id, new ColumnSet("name"))["name"]);

            using (var linq = new OrganizationServiceContext(service))
                trace.Trace("{0} by LINQ", linq.CreateQuery<Account>().Select(account => account.Name).ToList().Count);

            var parent = new Entity("account") { ["name"] = "Parent" };
            parent.RelatedEntities[new Relationship("account_letters")] = new EntityCollection(new[] { new Entity("letter") { ["subject"] = "Child", ["activityid"] = Guid.Empty } });
            service.Create(parent);
            var child = service.RetrieveMultiple(new QueryExpression("letter") { ColumnSet = new ColumnSet("subject") }).Entities[0];
            var again = service.Retrieve("letter", child.Id, new ColumnSet("subject"))["subject"];

            var reading = new ExecuteMultipleRequest { Requests = new OrganizationRequestCollection(), Settings = new ExecuteMultipleSettings { ReturnResponses = true } };
            reading.Requests.Add(new RetrieveRequest { Target = made.ToEntityReference(), ColumnSet = new ColumnSet("name") });
            var read = (Account)((RetrieveResponse)((ExecuteMultipleResponse)service.Execute(reading)).Responses[0].Response).Entity;
            trace.Trace("{0} {1} {2} {3} {4}", byKey["accountnumber"], isThere, again, read.Name, 1.5m + " " + decimal.Parse("1.5") + " " + Encoding.GetEncoding(1252).GetByteCount("ä"));

            var notifications = (IServiceEndpointNotificationService)provider.GetService(typeof(IServiceEndpointNotificationService));
            MemoryCache.Default.Set("stars", stars, DateTimeOffset.Now.AddMinutes(1));
            trace.Trace("{0} {1} {2} {3}", isSame, stars, subject, renamed);

            // Dataverse takes everything back at once, also when the code goes on: the last three are refused, whatever worked before.
            var unknown = made.ToEntityReference();
            foreach (var call in new Action[]
            {
                () => service.Delete("account", unknown.Id),
                () => service.Retrieve("account", unknown.Id, new ColumnSet("name")),
                () => service.Create(new Entity("task")),
                () => service.Update(new Entity("account", unknown.Id) { ["name"] = "Too late" }),
            })
                try { call(); }
                catch (FaultException<OrganizationServiceFault> refused) { trace.Trace("{0}: {1}", refused.Detail.ErrorCode, refused.Message); }
        }
    }

    /// <summary>Does not look at what goes wrong.</summary>
    public class Careless : PluginBase
    {
        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            service.Create(new Entity("task") { ["subject"] = "Call" });
            var name = "nobody";
            try { name = service.Retrieve("account", context.PrimaryEntityId, new ColumnSet("name")).GetAttributeValue<string>("name"); }
            catch (Exception) { }
            trace.Trace("It is {0}", name);
        }
    }

    /// <summary>Goes on after Dataverse has refused to delete something.</summary>
    public class Stubborn : PluginBase
    {
        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var call = service.Create(new Entity("task") { ["subject"] = "Call" });
            var refused = 0;
            foreach (var next in new Action[]
            {
                () => service.Delete("task", Guid.NewGuid()),
                () => service.Retrieve("task", call, new ColumnSet("subject")),
                () => service.Create(new Entity("task") { ["subject"] = "Another call" }),
            })
                try { next(); }
                catch (FaultException<OrganizationServiceFault>) { refused++; }
            trace.Trace("{0} refused", refused);
        }
    }

    /// <summary>Works on another thread and waits for it.</summary>
    public class Parallel : PluginBase
    {
        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var sum = 1;
            Task.Run(() =>
            {
                sum++;
            }).Wait();
            sum += Later().Result;
            trace.Trace("{0}", sum);
        }

        static async Task<int> Later()
        {
            var two = 2;
            await Task.Delay(1);
            two += await One();
            return two;
        }

        static async Task<int> One()
        {
            await Task.Delay(1);
            return 1;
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
