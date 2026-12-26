using System;
using System.Reflection;
using Mono.Cecil;
using FieldAttributes = Mono.Cecil.FieldAttributes;
using TypeAttributes = Mono.Cecil.TypeAttributes;

namespace PluginToolkit
{
    /// <summary>
    /// To write a default value or an attribute, Mono.Cecil has to know what number is behind an enum. For one of the SDK or the
    /// framework it would look for a file, which the sandbox does not have. The process has loaded the type itself.
    /// </summary>
    sealed class EnumResolver : MetadataResolver
    {
        public EnumResolver(IAssemblyResolver build) : base(build) { }

        public override TypeDefinition Resolve(TypeReference type)
        {
            var found = base.Resolve(type);
            var element = type.GetElementType();
            if (found != null || !(element.Scope is AssemblyNameReference assembly)) return found;
            var loaded = Loaded(assembly, element);
            // Where even the file is missing, it is most likely the usual enum.
            return loaded == null || loaded.IsEnum ? StandIn(element, loaded == null ? typeof(int) : Enum.GetUnderlyingType(loaded)) : null;
        }

        static Type Loaded(AssemblyNameReference assembly, TypeReference type)
        {
            try { return Assembly.Load(assembly.FullName).GetType(type.FullName.Replace('/', '+')); }
            catch (Exception) { return null; }
        }

        static TypeDefinition StandIn(TypeReference type, Type number)
        {
            var types = type.Module.TypeSystem;
            var stored = (TypeReference)typeof(TypeSystem).GetProperty(number.Name).GetValue(types);
            var standIn = new TypeDefinition(type.Namespace, type.Name, TypeAttributes.Public | TypeAttributes.Sealed, new TypeReference("System", "Enum", type.Module, types.CoreLibrary));
            standIn.Fields.Add(new FieldDefinition("value__", FieldAttributes.Public | FieldAttributes.SpecialName | FieldAttributes.RTSpecialName, stored));
            return standIn;
        }
    }
}
