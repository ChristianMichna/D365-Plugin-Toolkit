using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;

namespace PluginToolkit
{
    /// <summary>Finds assemblies nobody has installed: Mono.Cecil inside the helper, the helper itself and what a build brings along.</summary>
    static class Assemblies
    {
        static readonly Assembly Self = typeof(Assemblies).Assembly;
        /// <summary>
        /// The name woven code knows the helper by. After an update the version before is still in the process, and by its
        /// usual name the runtime would find that one.
        /// </summary>
        public static readonly string SelfName = "PluginToolkit." + Self.ManifestModule.ModuleVersionId.ToString("N");
        static readonly ConcurrentDictionary<string, Assembly> Packed = new ConcurrentDictionary<string, Assembly>();
        /// <summary>The sandbox runs several builds in one process, so each assembly only sees what came with it.</summary>
        static readonly ConditionalWeakTable<Assembly, Dictionary<string, Assembly>> Builds = new ConditionalWeakTable<Assembly, Dictionary<string, Assembly>>();
        static int installed;

        public static void Install()
        {
            if (System.Threading.Interlocked.Exchange(ref installed, 1) == 0) AppDomain.CurrentDomain.AssemblyResolve += (_, wanted) => Find(wanted);
        }

        /// <summary>Loads a build of the user with everything it brought.</summary>
        public static Assembly Load(byte[] main, IEnumerable<byte[]> dependencies)
        {
            var build = new Dictionary<string, Assembly>(StringComparer.OrdinalIgnoreCase);
            foreach (var bytes in dependencies) Add(build, Assembly.Load(bytes));
            return Add(build, Assembly.Load(main));
        }

        /// <summary>Whether it came with a build of the user.</summary>
        public static bool IsLoaded(Assembly assembly) => Builds.TryGetValue(assembly, out _);

        /// <summary>The references of these assemblies that neither the sandbox nor the build has.</summary>
        public static List<string> Missing(Assembly main)
        {
            Builds.TryGetValue(main, out var build);
            return build.Values.SelectMany(assembly => assembly.GetReferencedAssemblies())
                .Where(name => !build.ContainsKey(name.Name) && !CanLoad(name))
                .Select(name => name.Name).Distinct().OrderBy(name => name, StringComparer.Ordinal).ToList();
        }

        static Assembly Add(Dictionary<string, Assembly> build, Assembly assembly)
        {
            build[assembly.GetName().Name] = assembly;
            Builds.Add(assembly, build);
            return assembly;
        }

        static bool CanLoad(AssemblyName name)
        {
            try { return Assembly.Load(name) != null; }
            catch (Exception) { return false; }
        }

        static Assembly Find(ResolveEventArgs wanted)
        {
            var name = new AssemblyName(wanted.Name).Name;
            if (name == SelfName) return Self;
            if (wanted.RequestingAssembly != null && Builds.TryGetValue(wanted.RequestingAssembly, out var build) && build.TryGetValue(name, out var found)) return found;
            return name.StartsWith("Mono.Cecil", StringComparison.Ordinal) ? Packed.GetOrAdd(name, Unpack) : null;
        }

        static Assembly Unpack(string name)
        {
            using (var stream = Self.GetManifestResourceStream(name))
            {
                if (stream == null) return null;
                var bytes = new System.IO.MemoryStream();
                stream.CopyTo(bytes);
                return Assembly.Load(bytes.ToArray());
            }
        }
    }
}
