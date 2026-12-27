using System;
using System.Collections.Generic;
using System.Linq;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>What a run on the computer of the user needs from the environment.</summary>
    static class Calls
    {
        /// <summary>
        /// Every request to Dataverse is a transaction of its own. So each comes with all the earlier ones that have changed something: that way
        /// the code finds what it has saved, and still nothing stays.
        /// </summary>
        public static Answer Make(List<Call> calls, IOrganizationServiceFactory factory)
        {
            OrganizationResponse response = null;
            for (var at = 0; at < calls.Count; at++)
            {
                var user = calls[at].UserId;
                try { response = factory.CreateOrganizationService(user == null ? (Guid?)null : Guid.Parse(user)).Execute((OrganizationRequest)SdkText.Read(calls[at].Request)); }
                catch (FaultException<OrganizationServiceFault> refused) { return new Answer { At = at, Error = refused.Message, Fault = SdkText.Write(refused.Detail) }; }
                catch (Exception refused) { return new Answer { At = at, Error = refused.Message }; }
            }
            return new Answer { Response = SdkText.Write(response) };
        }

        /// <summary>What does not depend on the call: the user, the organization and so on of a context.</summary>
        public static ParameterCollection Known(IPluginExecutionContext context)
        {
            var known = new ParameterCollection();
            foreach (var property in context.GetType().GetInterfaces().Where(type => type.Assembly == typeof(Entity).Assembly).SelectMany(type => type.GetProperties()))
                if (property.PropertyType.IsValueType || property.PropertyType == typeof(string) || property.PropertyType == typeof(EntityReference)) known[property.Name] = property.GetValue(context);
            return known;
        }
    }
}
