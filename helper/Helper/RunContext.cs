using System;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>The context of the real call, except for what belongs to the plug-in that is tried: its message and its parameters.</summary>
    sealed class RunContext : IPluginExecutionContext7
    {
        readonly IPluginExecutionContext real;

        public RunContext(IPluginExecutionContext real, string message, ParameterCollection inputs)
        {
            this.real = real;
            MessageName = message;
            InputParameters = inputs;
            var target = inputs.TryGetValue("Target", out var value) ? value as EntityReference ?? (value as Entity)?.ToEntityReference() : null;
            PrimaryEntityName = target?.LogicalName ?? real.PrimaryEntityName;
            PrimaryEntityId = target?.Id ?? real.PrimaryEntityId;
        }

        public string MessageName { get; }
        public ParameterCollection InputParameters { get; }
        public ParameterCollection OutputParameters { get; } = new ParameterCollection();
        public ParameterCollection SharedVariables { get; } = new ParameterCollection();
        public string PrimaryEntityName { get; }
        public Guid PrimaryEntityId { get; }

        public int Stage => real.Stage;
        public IPluginExecutionContext ParentContext => real.ParentContext;
        public int Mode => real.Mode;
        public int IsolationMode => real.IsolationMode;
        public int Depth => real.Depth;
        public Guid? RequestId => real.RequestId;
        public string SecondaryEntityName => real.SecondaryEntityName;
        public Guid UserId => real.UserId;
        public Guid InitiatingUserId => real.InitiatingUserId;
        public Guid BusinessUnitId => real.BusinessUnitId;
        public Guid OrganizationId => real.OrganizationId;
        public string OrganizationName => real.OrganizationName;
        public EntityImageCollection PreEntityImages => real.PreEntityImages;
        public EntityImageCollection PostEntityImages => real.PostEntityImages;
        public EntityReference OwningExtension => real.OwningExtension;
        public Guid CorrelationId => real.CorrelationId;
        public bool IsExecutingOffline => real.IsExecutingOffline;
        public bool IsOfflinePlayback => real.IsOfflinePlayback;
        public bool IsInTransaction => real.IsInTransaction;
        public Guid OperationId => real.OperationId;
        public DateTime OperationCreatedOn => real.OperationCreatedOn;

        public Guid UserAzureActiveDirectoryObjectId => ((IPluginExecutionContext2)real).UserAzureActiveDirectoryObjectId;
        public Guid InitiatingUserAzureActiveDirectoryObjectId => ((IPluginExecutionContext2)real).InitiatingUserAzureActiveDirectoryObjectId;
        public Guid InitiatingUserApplicationId => ((IPluginExecutionContext2)real).InitiatingUserApplicationId;
        public Guid PortalsContactId => ((IPluginExecutionContext2)real).PortalsContactId;
        public bool IsPortalsClientCall => ((IPluginExecutionContext2)real).IsPortalsClientCall;
        public Guid AuthenticatedUserId => ((IPluginExecutionContext3)real).AuthenticatedUserId;
        public EntityImageCollection[] PreEntityImagesCollection => ((IPluginExecutionContext4)real).PreEntityImagesCollection;
        public EntityImageCollection[] PostEntityImagesCollection => ((IPluginExecutionContext4)real).PostEntityImagesCollection;
        public string InitiatingUserAgent => ((IPluginExecutionContext5)real).InitiatingUserAgent;
        public string EnvironmentId => ((IPluginExecutionContext6)real).EnvironmentId;
        public Guid TenantId => ((IPluginExecutionContext6)real).TenantId;
        public bool IsApplicationUser => ((IPluginExecutionContext7)real).IsApplicationUser;
    }
}
