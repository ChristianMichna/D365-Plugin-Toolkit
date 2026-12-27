using System;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Contoso.Sales
{
    /// <summary>For steps on account. Before an account is saved it tidies up the phone number, after that it plans a call. Uses only tables every environment has.</summary>
    public class WatchAccount : PluginBase
    {
        readonly string subject;
        readonly string secret;

        public WatchAccount(string configuration, string secureConfiguration)
        {
            subject = string.IsNullOrEmpty(configuration) ? "Call" : configuration;
            secret = secureConfiguration?.Trim();
        }

        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            trace.Trace("{0} of {1} in stage {2}, secure configuration: {3}", context.MessageName, context.PrimaryEntityName, context.Stage, secret);
            trace.Trace("{0} mode {1} in transaction {2}, step {3}, within {4} {5}", context.PrimaryEntityId, context.Mode, context.IsInTransaction, context.OwningExtension.Id, context.ParentContext?.MessageName, context.ParentContext?.Stage);
            if (context.MessageName == "SetState")
            {
                context.OutputParameters["name"] = NameBefore(context);
                return;
            }
            if (context.MessageName == "Delete")
            {
                throw new InvalidPluginExecutionException(context.PreEntityImages["before"].GetAttributeValue<string>("name") + " must stay.");
            }
            var target = (Entity)context.InputParameters["Target"];
            context.PreEntityImages.TryGetValue("before", out var before);
            if (context.Stage < 40)
            {
                if (subject == "Show") Show(target, context, service, trace);
                var phone = target.GetAttributeValue<string>("telephone1");
                if (phone == null) return;
                target["telephone1"] = phone.Replace(" ", "");
                if (before != null) target["description"] = "Phone was " + before.GetAttributeValue<string>("telephone1");
                target.Attributes.Remove("fax");
                return;
            }
            var account = context.PostEntityImages["after"];
            var call = new Entity("task");
            call["subject"] = subject + " " + account.GetAttributeValue<string>("telephone1");
            if (before != null) call["description"] = "Phone was " + before.GetAttributeValue<string>("telephone1");
            call["regardingobjectid"] = target.ToEntityReference();
            service.Create(call);
        }

        /// <summary>On its own, because an older SDK does not know this context.</summary>
        static object NameBefore(IPluginExecutionContext context) => ((IPluginExecutionContext4)context).PreEntityImagesCollection[0]["before"]["name"];

        /// <summary>Every way a plug-in can give its secure configuration away.</summary>
        void Show(Entity target, IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var note = new Entity("task");
            target["description"] = note["description"] = context.OutputParameters["shown"] = "It is " + secret;
            service.Create(note);
            service.Retrieve(target.LogicalName, target.Id, new ColumnSet("name"));
            try { service.Update(note); }
            catch (Exception refused) { trace.Trace(refused.Message); }
            throw new InvalidPluginExecutionException("Refused: " + secret);
        }
    }
}
