#nullable enable
using System.Reflection;
using Mono.Cecil;

namespace PluginToolkit;

/// <summary>
/// The context of a plug-in has got new interfaces over the years, up to IPluginExecutionContext7. A build may come with an SDK that has only
/// some of them. So the program loads itself once more, without the interfaces that SDK does not know.
/// </summary>
static class OwnCopy
{
    public static Assembly For(IEnumerable<byte[]> sdk)
    {
        var files = sdk.ToList();
        var loaded = files.Select(Assembly.Load).ToDictionary(assembly => assembly.GetName().Name!, StringComparer.OrdinalIgnoreCase);
        // Every reference to the SDK gets this one, whatever version it asks for.
        AppDomain.CurrentDomain.AssemblyResolve += (_, wanted) => loaded.GetValueOrDefault(new AssemblyName(wanted.Name).Name!);
        using var own = AssemblyDefinition.ReadAssembly(typeof(OwnCopy).Assembly.Location);
        foreach (var type in own.MainModule.GetTypes())
            foreach (var known in type.Interfaces.Where(known => loaded.TryGetValue(known.InterfaceType.Scope.Name, out var from) && from.GetType(known.InterfaceType.FullName) == null).ToList())
                type.Interfaces.Remove(known);
        var written = new MemoryStream();
        own.Write(written);
        return Assembly.Load(written.ToArray());
    }
}
