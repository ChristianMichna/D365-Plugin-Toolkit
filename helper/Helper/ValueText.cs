using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace PluginToolkit
{
    /// <summary>
    /// Values as the user reads them, one line for each part. It runs no code of the build, because that could change the
    /// run: of its types it reads fields and never properties, and it does not walk through a sequence that is not there yet.
    /// </summary>
    static class ValueText
    {
        public const int Short = 1000, Long = 10_000;
        const int Deepest = 3, MostItems = 20;

        /// <summary>A class of the build may override the properties over these fields.</summary>
        static readonly FieldInfo RecordId = Stored(typeof(Entity), "_id"), ExceptionMessage = Stored(typeof(Exception), "_message");

        public static string Of(object value, int length)
        {
            var text = new StringBuilder();
            Write(text, value, 0, length);
            return Cut(text.ToString(), length);
        }

        public static string Cut(string text, int length) => text.Length <= length ? text : text.Substring(0, length) + "…";

        /// <summary>Null when a class of the build makes its message itself.</summary>
        public static string MessageOf(Exception problem) => IsOfBuild(problem.GetType()) ? (string)ExceptionMessage?.GetValue(problem) : problem.Message;

        static FieldInfo Stored(Type type, string name) => type.GetField(name, BindingFlags.Instance | BindingFlags.NonPublic);

        static bool IsOfBuild(Type type) => !type.IsArray && Assemblies.IsLoaded(type.Assembly);

        static void Write(StringBuilder text, object value, int depth, int length)
        {
            if (text.Length > length) return;
            switch (value)
            {
                case null: text.Append("null"); return;
                case string plain: text.Append('"').Append(Cut(plain, length)).Append('"'); return;
                case bool yes: text.Append(yes ? "true" : "false"); return;
                case DateTime time: text.Append(time.ToString(time.TimeOfDay == TimeSpan.Zero ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)).Append(time.Kind == DateTimeKind.Utc ? " UTC" : ""); return;
                case Enum _:
                case Guid _:
                case TimeSpan _:
                case DateTimeOffset _:
                case decimal _:
                case Uri _:
                case Version _:
                    text.Append(Convert.ToString(value, CultureInfo.InvariantCulture)); return;
                case Type itself: text.Append(TypeName.Of(itself)); return;
                case Money money: Write(text, money.Value, depth, length); return;
                case OptionSetValue choice: Write(text, choice.Value, depth, length); return;
                case AliasedValue aliased: Write(text, aliased.Value, depth, length); return;
                case EntityReference reference: text.Append(reference.LogicalName).Append(' ').Append(reference.Id); if (reference.Name != null) text.Append(" (").Append(reference.Name).Append(')'); return;
                case ColumnSet columns: text.Append(columns.AllColumns ? "*" : string.Join(", ", columns.Columns)); return;
                case FetchExpression fetch: text.Append(fetch.Query); return;
                case QueryExpression query: Query(text, query, depth, length); return;
                case Entity record:
                    var id = RecordId?.GetValue(record);
                    text.Append(record.LogicalName).Append(Equals(id, Guid.Empty) ? null : " " + id);
                    Pairs(text, record.Attributes, depth, length);
                    return;
                case OrganizationRequest request: text.Append(request.RequestName); Pairs(text, request.Parameters, depth, length); return;
                case OrganizationResponse response: Lines(text, response.Results, depth, length); return;
                case QueryByAttribute simple:
                    text.Append(simple.EntityName);
                    NewLine(text, depth + 1).Append("columns: ");
                    Write(text, simple.ColumnSet, depth + 1, length);
                    Pairs(text, simple.Attributes.Zip(simple.Values, (name, wanted) => new KeyValuePair<string, object>(name, wanted)), depth, length);
                    return;
                case Exception problem:
                    text.Append(problem.GetType().Name);
                    if (MessageOf(problem) is string message) text.Append(": ").Append(message);
                    Fields(text, problem, depth, length);
                    return;
                case object own when IsOfBuild(own.GetType()): text.Append(TypeName.Of(own.GetType())); Fields(text, own, depth, length); return;
                case IPluginExecutionContext context:
                    text.Append("message: ").Append(context.MessageName).Append("\nstage: ").Append(context.Stage).Append("\ndepth: ").Append(context.Depth).Append("\ninputs:");
                    Pairs(text, context.InputParameters, depth, length);
                    return;
                case EntityCollection records: Items(text, records.Entities, records.Entities.Count, depth, length); return;
                case DataCollection<string, object> pairs: Lines(text, pairs, depth, length); return;
                case IDictionary table: Items(text, table.Cast<DictionaryEntry>().Select(entry => new KeyValuePair<object, object>(entry.Key, entry.Value)), table.Count, depth, length); return;
                case ICollection wrapper when wrapper.GetType().Namespace == "System.Collections.ObjectModel":
                    // It would ask the list inside, which can be one of the build.
                    var inside = wrapper.GetType().GetFields(BindingFlags.Instance | BindingFlags.NonPublic).FirstOrDefault(field => field.FieldType.IsInterface);
                    if (inside == null) text.Append(TypeName.Of(wrapper.GetType())); else Write(text, inside.GetValue(wrapper), depth, length);
                    return;
                case ICollection list: Items(text, list.Cast<object>(), list.Count, depth, length); return;
            }
            var type = value.GetType();
            if (type.IsPrimitive) text.Append(Convert.ToString(value, CultureInfo.InvariantCulture));
            else if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(KeyValuePair<,>)) Pair(text, value, depth, length);
            else if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(HashSet<>)) Items(text, (IEnumerable)value, (int)type.GetProperty("Count").GetValue(value), depth, length);
            else if (type.FullName.StartsWith("System.ValueTuple`", StringComparison.Ordinal)) Tuple(text, value, depth, length);
            else text.Append(TypeName.Of(type));
        }

        static void Items(StringBuilder text, IEnumerable items, int count, int depth, int length)
        {
            text.Append('[').Append(count).Append(']');
            if (depth >= Deepest) return;
            var shown = 0;
            foreach (var item in items)
            {
                if (shown++ == MostItems) { NewLine(text, depth + 1).Append('…'); return; }
                NewLine(text, depth + 1);
                Write(text, item, depth + 1, length);
            }
        }

        static void Pairs(StringBuilder text, IEnumerable<KeyValuePair<string, object>> pairs, int depth, int length)
        {
            if (depth >= Deepest) return;
            foreach (var pair in pairs)
            {
                if (text.Length > length) return;
                NewLine(text, depth + 1).Append(pair.Key).Append(": ");
                Write(text, pair.Value, depth + 1, length);
            }
        }

        /// <summary>Pairs that stand for themselves, without a line before them.</summary>
        static void Lines(StringBuilder text, IEnumerable<KeyValuePair<string, object>> pairs, int depth, int length)
        {
            var first = depth == 0;
            foreach (var pair in pairs)
            {
                if (text.Length > length) return;
                if (!first) NewLine(text, depth);
                first = false;
                text.Append(pair.Key).Append(": ");
                Write(text, pair.Value, depth + 1, length);
            }
        }

        static void Pair(StringBuilder text, object pair, int depth, int length)
        {
            Write(text, pair.GetType().GetProperty("Key").GetValue(pair), depth, length);
            text.Append(": ");
            Write(text, pair.GetType().GetProperty("Value").GetValue(pair), depth, length);
        }

        static void Tuple(StringBuilder text, object tuple, int depth, int length)
        {
            var first = true;
            foreach (var field in tuple.GetType().GetFields())
            {
                text.Append(first ? "(" : ", ");
                first = false;
                Write(text, field.GetValue(tuple), Deepest, length);
            }
            text.Append(')');
        }

        /// <summary>The fields a value has from the build, not those of a class it extends.</summary>
        static void Fields(StringBuilder text, object value, int depth, int length)
        {
            if (depth >= Deepest) return;
            for (var type = value.GetType(); type != null && IsOfBuild(type); type = type.BaseType)
                foreach (var field in type.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly).Take(MostItems))
                {
                    // <Name>k__BackingField holds the property Name, <Name>i__Field that of an anonymous type.
                    var name = field.Name[0] == '<' ? field.Name.Substring(1, field.Name.IndexOf('>') - 1) : field.Name;
                    if (name.Length == 0) continue;
                    NewLine(text, depth + 1).Append(name).Append(": ");
                    Write(text, FieldReader.Read(field, value), depth + 1, length);
                }
        }

        static void Query(StringBuilder text, QueryExpression query, int depth, int length)
        {
            text.Append(query.EntityName);
            NewLine(text, depth + 1).Append("columns: ");
            Write(text, query.ColumnSet, depth + 1, length);
            Filter(text, query.Criteria, depth + 1, length);
            foreach (var link in query.LinkEntities) Link(text, link, depth + 1, length);
            foreach (var order in query.Orders) NewLine(text, depth + 1).Append("order: ").Append(order.AttributeName).Append(' ').Append(order.OrderType);
            if (query.TopCount != null) NewLine(text, depth + 1).Append("top: ").Append(query.TopCount);
        }

        static void Link(StringBuilder text, LinkEntity link, int depth, int length)
        {
            NewLine(text, depth).Append("link: ").Append(link.LinkToEntityName).Append(" (").Append(link.LinkFromAttributeName).Append(" = ").Append(link.LinkToAttributeName).Append(", ").Append(link.JoinOperator).Append(')');
            Filter(text, link.LinkCriteria, depth + 1, length);
            foreach (var next in link.LinkEntities) Link(text, next, depth + 1, length);
        }

        static void Filter(StringBuilder text, FilterExpression filter, int depth, int length)
        {
            if (filter.Conditions.Count + filter.Filters.Count == 0) return;
            NewLine(text, depth).Append(filter.FilterOperator == LogicalOperator.And ? "and" : "or");
            foreach (var condition in filter.Conditions)
            {
                NewLine(text, depth + 1).Append(condition.EntityName == null ? "" : condition.EntityName + ".").Append(condition.AttributeName).Append(' ').Append(condition.Operator);
                foreach (var value in condition.Values) { text.Append(' '); Write(text, value, Deepest, length); }
            }
            foreach (var inner in filter.Filters) Filter(text, inner, depth + 1, length);
        }

        static StringBuilder NewLine(StringBuilder text, int depth) => text.Append('\n').Append(' ', depth * 2);
    }

    static class TypeName
    {
        static readonly Dictionary<Type, string> Short = new Dictionary<Type, string>
        {
            [typeof(object)] = "object",
            [typeof(string)] = "string",
            [typeof(bool)] = "bool",
            [typeof(int)] = "int",
            [typeof(long)] = "long",
            [typeof(double)] = "double",
            [typeof(float)] = "float",
            [typeof(decimal)] = "decimal",
            [typeof(char)] = "char",
            [typeof(byte)] = "byte",
        };

        public static string Of(Type type)
        {
            if (type == null) return "";
            // The recorder stands in for a service, which is nothing the user has to know.
            if (type == typeof(RunContext) || type == typeof(RealCall)) type = typeof(IPluginExecutionContext);
            else if (type == typeof(RunServices)) type = typeof(IServiceProvider);
            else if (type == typeof(RunService)) type = typeof(IOrganizationService);
            if (Short.TryGetValue(type, out var name)) return name;
            if (type.IsArray) return Of(type.GetElementType()) + "[]";
            if (Nullable.GetUnderlyingType(type) is Type inner) return Of(inner) + "?";
            if (!type.IsGenericType) return type.Name;
            if (type.Name.StartsWith("<>f__AnonymousType", StringComparison.Ordinal)) return "anonymous";
            var end = type.Name.IndexOf('`');
            return (end < 0 ? type.Name : type.Name.Substring(0, end)) + "<" + string.Join(", ", type.GetGenericArguments().Select(Of)) + ">";
        }
    }
}
