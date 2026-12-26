using System;
using System.Collections.Concurrent;
using System.Reflection;
using System.Reflection.Emit;

namespace PluginToolkit
{
    /// <summary>
    /// Reads a field the way code does. Reflection would first run the static fields of the class, which the build itself may
    /// only need later or never.
    /// </summary>
    static class FieldReader
    {
        static readonly ConcurrentDictionary<FieldInfo, Func<object, object>> Known = new ConcurrentDictionary<FieldInfo, Func<object, object>>();

        public static object Read(FieldInfo field, object holder) => Known.GetOrAdd(field, Make)(holder);

        static Func<object, object> Make(FieldInfo field)
        {
            if (field.FieldType.IsPointer) return _ => null;
            var owner = field.DeclaringType;
            var method = new DynamicMethod("Read", typeof(object), new[] { typeof(object) }, owner.Module, true);
            var il = method.GetILGenerator();
            il.Emit(OpCodes.Ldarg_0);
            il.Emit(owner.IsValueType ? OpCodes.Unbox : OpCodes.Castclass, owner);
            il.Emit(OpCodes.Ldfld, field);
            if (field.FieldType.IsValueType) il.Emit(OpCodes.Box, field.FieldType);
            il.Emit(OpCodes.Ret);
            return (Func<object, object>)method.CreateDelegate(typeof(Func<object, object>));
        }
    }
}
