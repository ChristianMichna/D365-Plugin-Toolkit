using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>What a run on the computer of the user needs from the environment.</summary>
    static class Calls
    {
        public const string Culture = "Culture";

        /// <summary>
        /// Every request to Dataverse is a transaction of its own. So each comes with all the earlier ones that have changed something: that way
        /// the code finds what it has saved, and still nothing stays. Refused ones come along too, because many of them end the transaction: from then on
        /// Dataverse finds nothing of what the code has saved, and refuses to save more.
        /// </summary>
        public static Answer Make(List<Call> calls, IOrganizationServiceFactory factory)
        {
            OrganizationResponse response = null;
            var known = new HashSet<string>();
            for (var at = 0; at < calls.Count; at++)
            {
                var user = calls[at].UserId;
                var request = (OrganizationRequest)SdkText.Read(calls[at].Request);
                try
                {
                    foreach (var table in IsReading(request) ? Enumerable.Empty<string>() : Tables(request).Except(known).ToList())
                    {
                        if (!StepRun.IsStandard(StepRun.Describe(factory.CreateOrganizationService(null), table)))
                            return new Answer { End = table + " is an elastic or virtual table. Dataverse cannot take back a change there, so a run on your computer does not make one." };
                        known.Add(table);
                    }
                    response = factory.CreateOrganizationService(user == null ? (Guid?)null : Guid.Parse(user)).Execute(request);
                    if (calls[at].Refused) return new Answer { End = "The environment has changed during the run. It now does a call that it refused before." };
                }
                catch (Exception) when (calls[at].Refused) { }
                catch (FaultException<OrganizationServiceFault> refused) { return new Answer { At = at, Error = refused.Message, Fault = SdkText.Write(refused.Detail) }; }
                catch (Exception refused) { return new Answer { At = at, Error = refused.Message }; }
            }
            return new Answer { Response = SdkText.Write(response) };
        }

        public static bool IsReading(OrganizationRequest request) => request.RequestName.StartsWith("Retrieve", StringComparison.Ordinal) || request.RequestName == "WhoAmI";

        /// <summary>The records a request writes, also those within others.</summary>
        public static IEnumerable<Entity> Records(OrganizationRequest request) => request.Parameters.Values.SelectMany(value =>
            value is Entity one ? WithRelated(one)
            : value is EntityCollection many ? many.Entities.SelectMany(WithRelated)
            : value is OrganizationRequestCollection inner ? inner.SelectMany(Records)
            : Enumerable.Empty<Entity>());

        static IEnumerable<Entity> WithRelated(Entity record) => new[] { record }.Concat(record.RelatedEntities.Values.SelectMany(related => related.Entities).SelectMany(WithRelated));

        static IEnumerable<string> Tables(OrganizationRequest request) => Records(request).Select(record => record.LogicalName)
            .Concat(References(request).Select(reference => reference.LogicalName)).Where(name => !string.IsNullOrEmpty(name));

        static IEnumerable<EntityReference> References(OrganizationRequest request) =>
            request.Parameters.Values.SelectMany(value =>
                value is EntityReference one ? new[] { one }
                : value is EntityReferenceCollection many ? many
                : value is OrganizationRequestCollection inner ? inner.SelectMany(References)
                : Enumerable.Empty<EntityReference>());

        /// <summary>What does not depend on the call: the user, the organization and so on of a context.</summary>
        public static ParameterCollection Known(IPluginExecutionContext context)
        {
            var known = new ParameterCollection();
            foreach (var property in context.GetType().GetInterfaces().Where(type => type.Assembly == typeof(Entity).Assembly).SelectMany(type => type.GetProperties()))
                if (property.PropertyType.IsValueType || property.PropertyType == typeof(string) || property.PropertyType == typeof(EntityReference)) known[property.Name] = property.GetValue(context);
            // The code shall write and read numbers and dates the same way.
            known[Culture] = CultureInfo.CurrentCulture.Name;
            return known;
        }
    }
}
