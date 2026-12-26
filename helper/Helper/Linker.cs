using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using Mono.Cecil;

namespace PluginToolkit
{
    /// <summary>Changes the names by which the files of a build refer to each other.</summary>
    static class Linker
    {
        public static List<byte[]> Relink(List<byte[]> files, string suffix)
        {
            var resolver = new Files();
            var assemblies = files.Select(file => AssemblyDefinition.ReadAssembly(new MemoryStream(file), new ReaderParameters { AssemblyResolver = resolver })).ToList();
            foreach (var assembly in assemblies) resolver.Known[assembly.Name.Name] = assembly;
            return assemblies.Select((assembly, index) =>
            {
                var references = assembly.MainModule.AssemblyReferences.Where(reference => resolver.Known.ContainsKey(reference.Name)).ToList();
                if (references.Count == 0) return files[index];
                ReadAttributes(assembly, references.Select(reference => Encoding.UTF8.GetBytes(", " + reference.Name)).ToList());
                foreach (var reference in references) reference.Name += suffix;
                return Weaver.Write(assembly);
            }).ToList();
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

        /// <summary>To read an enum in an attribute, Mono.Cecil has to look at the file it comes from. Without it the attribute stays as it is.</summary>
        sealed class Files : IAssemblyResolver
        {
            public readonly Dictionary<string, AssemblyDefinition> Known = new Dictionary<string, AssemblyDefinition>(StringComparer.OrdinalIgnoreCase);

            public AssemblyDefinition Resolve(AssemblyNameReference name) => Known.TryGetValue(name.Name, out var found) ? found : throw new AssemblyResolutionException(name);
            public AssemblyDefinition Resolve(AssemblyNameReference name, ReaderParameters parameters) => Resolve(name);
            public void Dispose() { }
        }
    }
}
