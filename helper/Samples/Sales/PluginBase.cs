using System;
using Microsoft.Xrm.Sdk;

namespace Contoso.Sales
{
    /// <summary>The way many projects write it: one place that unpacks the services and wraps every error. An empty id stands for the user of the context.</summary>
    public abstract class PluginBase : IPlugin
    {
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)provider.GetService(typeof(ITracingService));
            var service = ((IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(Guid.Empty);
            try
            {
                Run(context, service, trace);
            }
            catch (Exception problem) when (!(problem is InvalidPluginExecutionException))
            {
                trace.Trace("{0} failed", GetType().Name);
                throw new InvalidPluginExecutionException("The operation failed: " + problem.Message, problem);
            }
        }

        protected abstract void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace);
    }
}
