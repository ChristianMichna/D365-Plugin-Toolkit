using System;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>
    /// The Custom API the tool brings into a Dev environment. It runs the build that comes with the call, inside the
    /// transaction of the call. A trial run ends with an error on purpose: only that makes Dataverse roll everything back.
    /// </summary>
    public sealed class RunApi : IPlugin
    {
        static RunApi() => Assemblies.Install();

        public void Execute(IServiceProvider services)
        {
            var context = (IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext));
            // The other methods need Mono.Cecil, which Assemblies.Install has to make known first.
            var answer = Work.Do((string)context.InputParameters["Request"], services, out var keep);
            if (!keep) throw new InvalidPluginExecutionException(Wire.Mark + answer);
            context.OutputParameters["Answer"] = answer;
        }
    }

    static class Work
    {
        public static readonly string Version = typeof(Work).Assembly.GetName().Version.ToString();

        public static string Do(string packed, IServiceProvider services, out bool keep)
        {
            var request = Wire.Read<Request>(packed);
            if (request.Helper != Version) throw new InvalidPluginExecutionException(Wire.OtherVersion + Version);
            // These change nothing, so there is nothing to roll back.
            keep = true;
            if (request.Do == "describe") return Wire.Write(Runner.Describe(request));
            if (request.Do == "names") return Wire.Write(Runner.FindNames(request));
            if (request.Do == "context") return Wire.Write(new Answer { Response = SdkText.Write(Calls.Known((IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext)))) });
            if (request.Do == "listen")
            {
                var user = ((IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext))).UserId;
                Listen.Start(Guid.Parse(request.Step.Id), Guid.Parse(request.Listener), ((IOrganizationServiceFactory)services.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(user));
                return Wire.Write(new Answer());
            }
            if (request.Do == "calls")
            {
                keep = false;
                var answer = Wire.Write(Calls.Make(request.Calls, (IOrganizationServiceFactory)services.GetService(typeof(IOrganizationServiceFactory))));
                return answer.Length <= Longest ? answer : Wire.Write(new Answer { End = "The answer of the environment is too large for a run on your computer. Read fewer rows or columns, or start a trial run without breakpoints." });
            }
            if (request.Do != "run") throw new InvalidPluginExecutionException("The helper does not know \"" + request.Do + "\". Update it.");
            var recording = Runner.Run(request, services);
            // A failed plug-in would not have kept anything either, and the change around a step is only made up.
            keep = request.Keep && request.Step == null && recording.Error == null;
            return Pack(recording);
        }

        /// <summary>Dataverse has let error texts of 5 MB through.</summary>
        const int Longest = 4_000_000;

        static string Pack(Recording recording)
        {
            var packed = Wire.Write(recording);
            for (var length = 500; packed.Length > Longest && length > 0; length /= 5)
            {
                recording.Events = Recorder.Shorten(recording.Events, recording.Error, length);
                packed = Wire.Write(recording);
            }
            return packed;
        }
    }
}
