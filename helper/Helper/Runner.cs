using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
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

        public static Recording Run(Request request, IServiceProvider services)
        {
            var methods = new List<Method>();
            var assembly = Load(request, methods);
            var type = assembly.GetType(request.ClassName)
                ?? throw new InvalidPluginExecutionException("The build has no class " + request.ClassName + ".");
            var context = new RunContext((IPluginExecutionContext)services.GetService(typeof(IPluginExecutionContext)), request.Message, Inputs.Read(request.Inputs));
            var recorder = new Recorder(methods);
            var own = new RunServices(services, context, recorder);
            // Dataverse does this for a plug-in it has registered: records come as the early-bound classes of its build.
            if (assembly.IsDefined(typeof(ProxyTypesAssemblyAttribute))) own.ProxyTypesAssembly = assembly;
            Exception error = null;
            using (recorder.Start())
            {
                try { Create(type).Execute(own); }
                catch (TargetInvocationException wrapped) when (wrapped.InnerException != null) { error = wrapped.InnerException; }
                catch (Exception thrown) { error = thrown; }
            }
            return recorder.Finish(context.OutputParameters, error);
        }

        static Assembly Load(Request request, List<Method> methods)
        {
            var main = Convert.FromBase64String(request.Assembly);
            // Without its PDB a build still runs, only its lines stay unknown.
            if (methods != null && !string.IsNullOrEmpty(request.Symbols)) main = Weaver.Weave(main, Convert.FromBase64String(request.Symbols), methods);
            return Assemblies.Load(main, (request.Dependencies ?? new List<string>()).Select(Convert.FromBase64String));
        }

        /// <summary>The way Dataverse makes a plug-in: with its two configurations when it asks for them. A Custom API has none.</summary>
        static IPlugin Create(Type type)
        {
            foreach (var count in new[] { 2, 1 })
            {
                var constructor = type.GetConstructor(Enumerable.Repeat(typeof(string), count).ToArray());
                if (constructor != null) return (IPlugin)constructor.Invoke(new object[count]);
            }
            return (IPlugin)Activator.CreateInstance(type);
        }
    }
}
