using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using Microsoft.Xrm.Sdk;
using Mono.Cecil;
using Mono.Cecil.Cil;
using Mono.Cecil.Pdb;

namespace PluginToolkit
{
    /// <summary>Makes the files of a build ready to be loaded: the recorder goes in, and they refer to each other by names of this run.</summary>
    static class Linker
    {
        /// <returns>The files, the one of the plug-in last.</returns>
        public static List<byte[]> Prepare(byte[] main, byte[] symbols, IEnumerable<byte[]> dependencies, List<Method> methods, string run)
        {
            var files = new Files(run);
            var assemblies = dependencies.Select(file => new { file, assembly = files.Read(file, null) }).Concat(new[] { new { file = main, assembly = files.Read(main, symbols) } }).ToList();
            if (symbols != null) Weaver.Weave(assemblies.Last().assembly.MainModule, methods);
            return assemblies.Select(entry =>
            {
                var references = entry.assembly.MainModule.AssemblyReferences.Where(files.Has).ToList();
                if (references.Count == 0 && (symbols == null || entry.file != main)) return entry.file;
                ReadAttributes(entry.assembly, references.Select(reference => Encoding.UTF8.GetBytes(", " + reference.Name)).ToList());
                foreach (var reference in references) reference.Name += run;
                return Write(entry.assembly);
            }).ToList();
        }

        /// <summary>The build as it is, to look into it.</summary>
        public static AssemblyDefinition Read(byte[] main, byte[] symbols, IEnumerable<byte[]> dependencies)
        {
            // Nothing is renamed here, and no name has this sign.
            var files = new Files("~");
            foreach (var file in dependencies) files.Read(file, null);
            return files.Read(main, symbols);
        }

        /// <summary>The code is no longer what was signed. The key stays, because it is part of the name others know the build by.</summary>
        static byte[] Write(AssemblyDefinition assembly)
        {
            assembly.MainModule.Attributes &= ~ModuleAttributes.StrongNameSigned;
            var written = new MemoryStream();
            assembly.Write(written);
            return written.ToArray();
        }

        /// <summary>
        /// An attribute names a class of another file as a text. Mono.Cecil writes that text again, with the new name, for each
        /// attribute somebody has asked for its arguments. The others it copies.
        /// </summary>
        static void ReadAttributes(AssemblyDefinition assembly, List<byte[]> names)
        {
            foreach (var attribute in Holders(assembly).Where(holder => holder.HasCustomAttributes).SelectMany(holder => holder.CustomAttributes))
            {
                var stored = attribute.GetBlob();
                if (names.Any(name => Contains(stored, name))) _ = attribute.HasConstructorArguments;
            }
        }

        static IEnumerable<ICustomAttributeProvider> Holders(AssemblyDefinition assembly)
        {
            yield return assembly;
            yield return assembly.MainModule;
            foreach (var type in assembly.MainModule.GetTypes())
            {
                yield return type;
                foreach (var member in type.Fields.Concat<ICustomAttributeProvider>(type.Properties).Concat(type.Events).Concat(type.GenericParameters)) yield return member;
                foreach (var method in type.Methods)
                {
                    yield return method;
                    yield return method.MethodReturnType;
                    foreach (var parameter in method.Parameters.Concat<ICustomAttributeProvider>(method.GenericParameters)) yield return parameter;
                }
            }
        }

        static bool Contains(byte[] bytes, byte[] part)
        {
            for (var start = 0; start + part.Length <= bytes.Length; start++)
            {
                var length = 0;
                while (length < part.Length && bytes[start + length] == part[length]) length++;
                if (length == part.Length) return true;
            }
            return false;
        }

        /// <summary>The files of a build, which know each other while Mono.Cecil works on them.</summary>
        sealed class Files : IAssemblyResolver
        {
            readonly Dictionary<string, AssemblyDefinition> known = new Dictionary<string, AssemblyDefinition>(StringComparer.OrdinalIgnoreCase);
            readonly string run;

            public Files(string run) { this.run = run; }

            public AssemblyDefinition Read(byte[] file, byte[] symbols)
            {
                var reading = new ReaderParameters { AssemblyResolver = this, MetadataResolver = new EnumResolver(this) };
                if (symbols != null)
                {
                    var isPortable = symbols.Length > 3 && symbols[0] == 'B' && symbols[1] == 'S' && symbols[2] == 'J' && symbols[3] == 'B';
                    reading.ReadSymbols = true;
                    reading.SymbolStream = new MemoryStream(symbols);
                    // Projects made with the templates of Visual Studio for plug-ins still write the old format of Windows.
                    reading.SymbolReaderProvider = isPortable ? (ISymbolReaderProvider)new PortablePdbReaderProvider() : new NativePdbReaderProvider();
                }
                try
                {
                    var assembly = AssemblyDefinition.ReadAssembly(new MemoryStream(file), reading);
                    return known[assembly.Name.Name] = assembly;
                }
                catch (SymbolsNotMatchingException) { throw new InvalidPluginExecutionException("The PDB does not belong to this DLL. Build the project again."); }
            }

            public bool Has(AssemblyNameReference name) => known.ContainsKey(name.Name);

            /// <returns>Null for everything that is not of the build.</returns>
            public AssemblyDefinition Resolve(AssemblyNameReference name) => known.TryGetValue(name.Name.Replace(run, ""), out var found) ? found : null;
            public AssemblyDefinition Resolve(AssemblyNameReference name, ReaderParameters parameters) => Resolve(name);
            public void Dispose() { }
        }
    }
}
