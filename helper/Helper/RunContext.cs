using System;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>The context of the real call, except for what belongs to the plug-in that is tried: its message and its parameters.</summary>
    sealed class RunContext : IPluginExecutionContext7
    {
        readonly IPluginExecutionContext real;
        readonly Guid primaryEntityId;
        int stage;

        /// <summary>Null for a Custom API.</summary>
        public StepRun Step { get; }

        public RunContext(IPluginExecutionContext real, Request request, IOrganizationServiceFactory factory)
        {
            this.real = real;
            stage = request.Step?.Stage ?? real.Stage;
            ParentContext = real.ParentContext;
            var inputs = InputParameters = Inputs.Read(request.Inputs);
            if (request.Step != null)
            {
                Step = new StepRun(request.Step, inputs, real.UserId, factory);
                MessageName = request.Step.Message;
                PrimaryEntityName = Step.Table ?? "none";
                ParentContext = stage < StepRun.InTransaction ? null : Operation();
                return;
            }
            MessageName = request.Message;
            var target = inputs.TryGetValue("Target", out var value) ? value as EntityReference ?? (value as Entity)?.ToEntityReference() : null;
            PrimaryEntityName = target?.LogicalName ?? real.PrimaryEntityName;
            primaryEntityId = target?.Id ?? real.PrimaryEntityId;
        }

        /// <summary>From the transaction on, Dataverse calls a step from within the operation that has set it off.</summary>
        RunContext Operation()
        {
            var operation = (RunContext)MemberwiseClone();
            operation.stage = StepRun.Saving;
            return operation;
        }

        public string MessageName { get; }
        public ParameterCollection InputParameters { get; }
        public ParameterCollection OutputParameters { get; } = new ParameterCollection();
        public ParameterCollection SharedVariables { get; } = new ParameterCollection();
        public string PrimaryEntityName { get; }
        public Guid PrimaryEntityId => Step?.Record ?? primaryEntityId;

        public int Stage => stage;
        public IPluginExecutionContext ParentContext { get; }
        public int Mode => Step?.Step.Mode ?? real.Mode;
        public int IsolationMode => real.IsolationMode;
        public int Depth => real.Depth;
        public Guid? RequestId => real.RequestId;
        public string SecondaryEntityName => real.SecondaryEntityName;
        public Guid UserId => Step?.UserId ?? real.UserId;
        public Guid InitiatingUserId => real.InitiatingUserId;
        public Guid BusinessUnitId => real.BusinessUnitId;
        public Guid OrganizationId => real.OrganizationId;
        public string OrganizationName => real.OrganizationName;
        public EntityImageCollection PreEntityImages => Step?.Before ?? real.PreEntityImages;
        public EntityImageCollection PostEntityImages => Step?.After ?? real.PostEntityImages;
        public EntityReference OwningExtension => Step == null ? real.OwningExtension : new EntityReference("sdkmessageprocessingstep", Guid.TryParse(Step.Step.Id, out var id) ? id : Guid.Empty) { Name = Step.Step.Name };
        public Guid CorrelationId => real.CorrelationId;
        public bool IsExecutingOffline => real.IsExecutingOffline;
        public bool IsOfflinePlayback => real.IsOfflinePlayback;
        public bool IsInTransaction => Step == null ? real.IsInTransaction : Stage >= StepRun.InTransaction && Mode == 0;
        public Guid OperationId => real.OperationId;
        public DateTime OperationCreatedOn => real.OperationCreatedOn;

        public Guid UserAzureActiveDirectoryObjectId => ((IPluginExecutionContext2)real).UserAzureActiveDirectoryObjectId;
        public Guid InitiatingUserAzureActiveDirectoryObjectId => ((IPluginExecutionContext2)real).InitiatingUserAzureActiveDirectoryObjectId;
        public Guid InitiatingUserApplicationId => ((IPluginExecutionContext2)real).InitiatingUserApplicationId;
        public Guid PortalsContactId => ((IPluginExecutionContext2)real).PortalsContactId;
        public bool IsPortalsClientCall => ((IPluginExecutionContext2)real).IsPortalsClientCall;
        public Guid AuthenticatedUserId => ((IPluginExecutionContext3)real).AuthenticatedUserId;
        public EntityImageCollection[] PreEntityImagesCollection => Step == null ? ((IPluginExecutionContext4)real).PreEntityImagesCollection : new[] { Step.Before };
        public EntityImageCollection[] PostEntityImagesCollection => Step == null ? ((IPluginExecutionContext4)real).PostEntityImagesCollection : new[] { Step.After };
        public string InitiatingUserAgent => ((IPluginExecutionContext5)real).InitiatingUserAgent;
        public string EnvironmentId => ((IPluginExecutionContext6)real).EnvironmentId;
        public Guid TenantId => ((IPluginExecutionContext6)real).TenantId;
        public bool IsApplicationUser => ((IPluginExecutionContext7)real).IsApplicationUser;
    }
}
