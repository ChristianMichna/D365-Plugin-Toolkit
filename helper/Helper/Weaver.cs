using System.Collections.Generic;
using System.Linq;
using Mono.Cecil;
using Mono.Cecil.Rocks;

namespace PluginToolkit
{
    /// <summary>Puts a call of the recorder before every line of the build that the PDB knows.</summary>
    static class Weaver
    {
        /// <param name="methods">Gets every woven method. Its place in the list is its number in the recording.</param>
        public static void Weave(ModuleDefinition module, List<Method> methods)
        {
            var probe = new ProbeCalls(module);
            foreach (var method in module.GetTypes().SelectMany(type => type.Methods).Where(method => method.HasBody).ToList())
            {
                var lines = method.DebugInformation.SequencePoints.Where(point => !point.IsHidden).ToList();
                if (lines.Count == 0) continue;
                new MethodWeaver(method, probe).Weave(lines, methods.Count);
                methods.Add(new Method { Name = NameOf(method), File = lines[0].Document.Url, Lines = lines.Select(point => point.StartLine).Distinct().OrderBy(line => line).ToList() });
            }
            foreach (var reference in module.AssemblyReferences.Where(reference => reference.Name == typeof(Probe).Assembly.GetName().Name)) reference.Name = Assemblies.SelfName;
        }

        /// <summary>What the user has written: Class.Method, also for a lambda and an async method.</summary>
        public static string NameOf(MethodDefinition method)
        {
            var type = method.DeclaringType;
            var name = method.Name;
            while (type.IsNested && type.Name[0] == '<')
            {
                if (type.Name.IndexOf('>') > 1) name = type.Name;
                type = type.DeclaringType;
            }
            var end = name[0] == '<' ? name.IndexOf('>') : -1;
            return type.Name + "." + (end > 1 ? name.Substring(1, end - 1) : name);
        }
    }
}
