using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Mono.Cecil;
using Mono.Cecil.Cil;
using Mono.Cecil.Pdb;
using Mono.Cecil.Rocks;

namespace PluginToolkit
{
    /// <summary>Puts a call of the recorder before every line of the build that the PDB knows.</summary>
    static class Weaver
    {
        /// <param name="methods">Gets every woven method. Its place in the list is its number in the recording.</param>
        public static byte[] Weave(byte[] build, byte[] symbols, List<Method> methods)
        {
            var isPortable = symbols.Length > 3 && symbols[0] == 'B' && symbols[1] == 'S' && symbols[2] == 'J' && symbols[3] == 'B';
            var reading = new ReaderParameters
            {
                ReadSymbols = true,
                SymbolStream = new MemoryStream(symbols),
                // Projects made with the templates of Visual Studio for plug-ins still write the old format of Windows.
                SymbolReaderProvider = isPortable ? (ISymbolReaderProvider)new PortablePdbReaderProvider() : new NativePdbReaderProvider(),
            };
            using (var assembly = Read(build, reading))
            {
                var module = assembly.MainModule;
                var probe = new ProbeCalls(module);
                foreach (var method in module.GetTypes().SelectMany(type => type.Methods).Where(method => method.HasBody).ToList())
                {
                    var lines = method.DebugInformation.SequencePoints.Where(point => !point.IsHidden).ToList();
                    if (lines.Count == 0) continue;
                    new MethodWeaver(method, probe).Weave(lines, methods.Count);
                    methods.Add(new Method { Name = NameOf(method), File = lines[0].Document.Url });
                }
                foreach (var reference in module.AssemblyReferences.Where(reference => reference.Name == typeof(Probe).Assembly.GetName().Name)) reference.Name = Assemblies.SelfName;
                return Write(assembly);
            }
        }

        /// <summary>Changes the names by which files of a build refer to each other.</summary>
        public static List<byte[]> Relink(List<byte[]> files, string suffix)
        {
            var assemblies = files.Select(file => AssemblyDefinition.ReadAssembly(new MemoryStream(file))).ToList();
            var names = new HashSet<string>(assemblies.Select(assembly => assembly.Name.Name), StringComparer.OrdinalIgnoreCase);
            return assemblies.Select((assembly, index) =>
            {
                var references = assembly.MainModule.AssemblyReferences.Where(reference => names.Contains(reference.Name)).ToList();
                if (references.Count == 0) return files[index];
                foreach (var reference in references) reference.Name += suffix;
                return Write(assembly);
            }).ToList();
        }

        /// <summary>The code is no longer what was signed. The key stays, because it is part of the name others know the build by.</summary>
        static byte[] Write(AssemblyDefinition assembly)
        {
            assembly.MainModule.Attributes &= ~ModuleAttributes.StrongNameSigned;
            var written = new MemoryStream();
            assembly.Write(written);
            return written.ToArray();
        }

        static AssemblyDefinition Read(byte[] build, ReaderParameters reading)
        {
            try { return AssemblyDefinition.ReadAssembly(new MemoryStream(build), reading); }
            catch (SymbolsNotMatchingException) { throw new InvalidPluginExecutionException("The PDB does not belong to this DLL. Build the project again."); }
        }

        /// <summary>What the user has written: Class.Method, also for a lambda and an async method.</summary>
        static string NameOf(MethodDefinition method)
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
