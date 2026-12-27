using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Runtime.ExceptionServices;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;

namespace PluginToolkit
{
    static class Runner
    {
        public static Description Describe(Request request)
        {
            var assembly = Load(request, null);
            var missing = Assemblies.Missing(assembly);
            Type[] types;
            // A type whose base class is missing cannot be loaded, but the others can.
            try { types = assembly.GetTypes(); }
            catch (ReflectionTypeLoadException some) { types = some.Types; }
            return new Description
            {
                Assembly = assembly.GetName().Name,
                Version = assembly.GetName().Version.ToString(),
                Classes = types.Where(type => type != null && !type.IsAbstract && !type.ContainsGenericParameters && typeof(IPlugin).IsAssignableFrom(type))
                    .Select(type => type.FullName).OrderBy(name => name, StringComparer.Ordinal).ToList(),
                Missing = missing,
            };
        }

        public static Names FindNames(Request request) =>
            NameFinder.Find(Linker.Read(Convert.FromBase64String(request.Assembly), Symbols(request), Dependencies(request)).MainModule);

        public static Recording Run(Request request, IServiceProvider services)
        {
            var clock = Stopwatch.StartNew();
            var methods = new List<Method>();
            var assembly = Load(request, methods);
            var type = assembly.GetType(request.ClassName)
                ?? throw new InvalidPluginExecutionException("The build has no class " + request.ClassName + ".");
            var factory = (IOrganizationServiceFactory)services.GetService(typeof(IOrganizationServiceFactory));
            var own = (IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext));
            IPluginExecutionContext context;
            StepRun step;
            Action prepare;
            if (request.Call == null)
            {
                var made = new RunContext(own, request, factory);
                context = made;
                step = made.Step;
                prepare = () => step?.Prepare(made.OutputParameters);
            }
            else
            {
                context = RealCall.Read(request.Call);
                step = new StepRun(context, own.UserId, factory);
                prepare = step.Repeat;
            }
            var recorder = new Recorder(methods, Recorder.Longest - clock.Elapsed);
            var given = new RunServices(services, context, recorder);
            Exception error = null;
            string secure = null;
            using (recorder.Start())
            {
                try
                {
                    secure = StepRun.SecureConfiguration(request.Step, factory);
                    prepare();
                    // Dataverse does this for a plug-in it has registered: records come as the early-bound classes of its build.
                    if (assembly.IsDefined(typeof(ProxyTypesAssemblyAttribute))) given.ProxyTypesAssembly = assembly;
                    Create(type, request.Step?.Configuration, secure).Execute(given);
                }
                catch (Exception thrown) { error = thrown; }
            }
            var recording = recorder.Finish(context.OutputParameters, error, step?.Changes(context.InputParameters), secure);
            recording.NewId = step?.NewId?.ToString();
            return recording;
        }

        static Assembly Load(Request request, List<Method> methods)
        {
            // Without its PDB a build still runs, only its lines stay unknown.
            return Assemblies.Load(Convert.FromBase64String(request.Assembly), methods == null ? null : Symbols(request), Dependencies(request), methods);
        }

        static byte[] Symbols(Request request) => string.IsNullOrEmpty(request.Symbols) ? null : Convert.FromBase64String(request.Symbols);

        static IEnumerable<byte[]> Dependencies(Request request) => (request.Dependencies ?? new List<string>()).Select(Convert.FromBase64String);

        static object Construct(ConstructorInfo constructor, object[] configurations)
        {
            try { return constructor.Invoke(configurations); }
            catch (TargetInvocationException wrapped)
            {
                ExceptionDispatchInfo.Capture(wrapped.InnerException).Throw();
                throw;
            }
        }

        /// <summary>The way Dataverse makes a plug-in: with its two configurations when it asks for them. A Custom API has none.</summary>
        static IPlugin Create(Type type, params object[] configurations)
        {
            foreach (var count in new[] { 2, 1 })
            {
                var constructor = type.GetConstructor(Enumerable.Repeat(typeof(string), count).ToArray());
                if (constructor != null) return (IPlugin)Construct(constructor, configurations.Take(count).ToArray());
            }
            return (IPlugin)Construct(type.GetConstructor(Type.EmptyTypes) ?? throw new InvalidPluginExecutionException(type.Name + " has no public constructor Dataverse could call."), new object[0]);
        }
    }
}
