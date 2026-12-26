using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Reflection;
using System.Text.RegularExpressions;

namespace PluginToolkit
{
    /// <summary>The calls the weaver puts into the build. They do nothing outside a run.</summary>
    public static class Probe
    {
        static readonly ConcurrentDictionary<Type, List<Field>> Known = new ConcurrentDictionary<Type, List<Field>>();

        public static int Enter(int method) => Recorder.Current?.Enter(method) ?? 0;

        public static void Leave(int frame) => Recorder.Current?.Leave(frame);

        public static void Line(int frame, int line) => Recorder.Current?.Line(frame, line);

        /// <summary>
        /// A line of an exception filter. It runs before the finally blocks of the methods the exception comes from, so those
        /// are not over yet.
        /// </summary>
        public static void Filter(int frame, int line) => Recorder.Current?.Line(frame, line, false);

        public static void Value(int frame, string name, object value, RuntimeTypeHandle type) => Recorder.Current?.Value(frame, name, value, Type.GetTypeFromHandle(type));

        /// <summary>
        /// Variables a lambda, an iterator or an async method uses live in an object the compiler has made. For the user they
        /// are still plain variables.
        /// </summary>
        /// <param name="unset">The keys of the fields that the method writes only after this line. Until then they hold nonsense.</param>
        public static void Hoisted(int frame, object holder, string unset)
        {
            if (holder == null || Recorder.Current == null) return;
            foreach (var field in Known.GetOrAdd(holder.GetType(), FieldsOf))
            {
                if (unset != null && unset.Contains(field.Key)) continue;
                var value = FieldReader.Read(field.Info, holder);
                if (field.Name == null) Hoisted(frame, value, unset);
                else Recorder.Current?.Value(frame, field.Name, value, field.Info.FieldType);
            }
        }

        internal static string Key(string typeName, string fieldName) => "|" + typeName + "." + fieldName + "|";

        internal static bool IsHolder(string typeName) => typeName.StartsWith("<>c__DisplayClass", StringComparison.Ordinal);

        static List<Field> FieldsOf(Type type)
        {
            var fields = new List<Field>();
            foreach (var info in type.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic))
            {
                var local = Regex.Match(info.Name, @"^<([^<>]+)>5__\d+$");
                if (IsHolder(info.FieldType.Name)) fields.Add(new Field(info, null));
                else if (local.Success) fields.Add(new Field(info, local.Groups[1].Value));
                else if (info.Name == "<>4__this") fields.Add(new Field(info, "this"));
                else if (info.Name[0] != '<') fields.Add(new Field(info, info.Name));
            }
            return fields;
        }

        sealed class Field
        {
            public readonly FieldInfo Info;
            public readonly string Key;
            /// <summary>Null for another holder inside this one.</summary>
            public readonly string Name;
            public Field(FieldInfo info, string name) { Info = info; Name = name; Key = Probe.Key(info.DeclaringType.Name, info.Name); }
        }
    }
}
