using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using Mono.Cecil;
using Mono.Cecil.Cil;

namespace PluginToolkit
{
    /// <summary>
    /// Finds the names of tables and columns that are written in the code of a build, without running it. It follows the values through
    /// each method as far as it can tell what they are: new Entity("task")["subject"] is a column of task. Where it cannot, the
    /// name stays without a table.
    /// </summary>
    sealed class NameFinder
    {
        const string Sdk = "Microsoft.Xrm.Sdk";
        readonly List<Found> found = new List<Found>();
        /// <summary>What queries in FetchXML call their answers. A record has them like columns.</summary>
        readonly HashSet<string> aliases = new HashSet<string>();
        /// <summary>By the full name of a static field that never changes.</summary>
        readonly Dictionary<string, string> fields = new Dictionary<string, string>();

        /// <summary>A record, a query or a part of one. What it belongs to can become known later.</summary>
        sealed class Row
        {
            string table;
            Row whole;
            Row from;
            bool isMixed;

            /// <summary>A list of columns, a filter and the like. Records and queries never become a part of others.</summary>
            public bool IsPart;
            /// <summary>A condition or an order on a linked table. Its columns are not of the table of its query.</summary>
            public bool IsOfLink;
            /// <summary>Of a link: the table it starts at.</summary>
            public Row From => from ?? (from = new Row());

            /// <summary>Null when it is not known, also after a second table took the place of the first.</summary>
            public string Table
            {
                get => IsOfLink || isMixed ? null : whole == null ? table : whole.Table;
                set
                {
                    var top = Top;
                    top.isMixed |= top.table != null && top.table != value;
                    top.table = value;
                }
            }

            Row Top => whole == null ? this : whole.Top;

            /// <summary>A part belongs to the first one that takes it.</summary>
            public void Join(Row other)
            {
                if (IsPart && whole == null && other != null && other.Top != this) whole = other;
            }
        }

        sealed class Found
        {
            public Name Name;
            public Row Row;
            public bool IsInFetch;
        }

        static readonly HashSet<string> Parts = new HashSet<string> { "ColumnSet", "FilterExpression", "ConditionExpression", "OrderExpression", "AttributeCollection", "KeyAttributeCollection" };

        /// <summary>The value null, which changes nothing about what a variable holds otherwise.</summary>
        static readonly object Nothing = new object();

        public static Names Find(ModuleDefinition module)
        {
            var finder = new NameFinder();
            foreach (var method in module.GetTypes().SelectMany(type => type.Methods).Where(method => method.Name == ".cctor" && method.HasBody)) finder.ReadTexts(method);
            foreach (var method in module.GetTypes().Where(type => TableOf(type) == null).SelectMany(type => type.Methods).Where(method => method.HasBody)) finder.Read(method);
            finder.found.RemoveAll(each => !each.IsInFetch && each.Name.Kind == "column" && finder.aliases.Contains(each.Name.Text));
            foreach (var each in finder.found) each.Name.Table = each.Row?.Table;
            return new Names { All = finder.found.Select(each => each.Name).GroupBy(name => new { name.Kind, name.Text, name.Table, name.File, name.Line }).Select(same => same.First()).ToList() };
        }

        /// <summary>static readonly string Name = "..."</summary>
        void ReadTexts(MethodDefinition method)
        {
            foreach (var instruction in method.Body.Instructions)
                if (instruction.Operand is string text && instruction.Next?.OpCode.Code == Code.Stsfld && instruction.Next.Operand is FieldDefinition field && field.IsInitOnly)
                    fields[field.FullName] = text;
        }

        void Read(MethodDefinition method)
        {
            var stack = new Stack<object>();
            var variables = new Dictionary<int, object>();
            var stacks = new Dictionary<Instruction, object[]>();
            foreach (var handler in method.Body.ExceptionHandlers.Where(handler => handler.HandlerType == ExceptionHandlerType.Catch)) stacks[handler.HandlerStart] = new object[1];
            var lines = new Queue<SequencePoint>(method.DebugInformation.SequencePoints.Where(point => !point.IsHidden).OrderBy(point => point.Offset));
            SequencePoint line = null;
            var isReached = true;
            foreach (var instruction in method.Body.Instructions)
            {
                if (stacks.TryGetValue(instruction, out var other)) stack = Merge(isReached ? stack.Reverse().ToArray() : other, other);
                else if (!isReached) stack.Clear();
                while (lines.Count > 0 && lines.Peek().Offset <= instruction.Offset) line = lines.Dequeue();
                Step(instruction, stack, variables, new Name { Method = Weaver.NameOf(method), File = line?.Document.Url, Line = line?.StartLine ?? 0 });
                if (instruction.Operand is Instruction target) Remember(stacks, target, stack);
                foreach (var each in instruction.Operand as Instruction[] ?? new Instruction[0]) Remember(stacks, each, stack);
                var flow = instruction.OpCode.FlowControl;
                isReached = flow != FlowControl.Branch && flow != FlowControl.Return && flow != FlowControl.Throw;
            }
        }

        static void Remember(Dictionary<Instruction, object[]> stacks, Instruction target, Stack<object> stack)
        {
            var now = stack.Reverse().ToArray();
            stacks[target] = stacks.TryGetValue(target, out var before) ? Merge(before, now).Reverse().ToArray() : now;
        }

        /// <summary>Two ways lead here. Only what is the same on both is known.</summary>
        static Stack<object> Merge(object[] one, object[] other) => new Stack<object>(one.Zip(other, (a, b) => ReferenceEquals(a, b) ? a : null));

        void Step(Instruction instruction, Stack<object> stack, Dictionary<int, object> variables, Name place)
        {
            object Pop() => stack.Count == 0 ? null : stack.Pop();
            var code = instruction.OpCode;
            switch (code.Code)
            {
                case Code.Ldstr:
                    ReadFetch((string)instruction.Operand, place);
                    stack.Push(instruction.Operand);
                    return;
                case Code.Ldsfld when fields.TryGetValue(((FieldReference)instruction.Operand).FullName, out var kept):
                    stack.Push(kept);
                    return;
                case Code.Ldnull:
                    stack.Push(Nothing);
                    return;
                case Code.Dup:
                    var top = Pop();
                    stack.Push(top);
                    stack.Push(top);
                    return;
                case Code.Castclass:
                case Code.Isinst:
                    return;
                case Code.Newarr:
                    Pop();
                    stack.Push(new List<object>());
                    return;
                case Code.Stelem_Ref:
                    var item = Pop();
                    Pop();
                    (Pop() as List<object>)?.Add(item);
                    return;
                case Code.Ldtoken when instruction.Operand is MethodReference used:
                    // A query in LINQ names the property of an early-bound class.
                    ReadProperty(used, place);
                    break;
                case Code.Call:
                case Code.Callvirt:
                case Code.Newobj:
                    var method = (MethodReference)instruction.Operand;
                    var values = method.Parameters.Select(_ => Pop()).Reverse().ToList();
                    var self = code.Code == Code.Newobj ? new Row { IsPart = Parts.Contains(method.DeclaringType.Name) } : method.HasThis ? Pop() : null;
                    var answer = Call(method, self as Row, values, place);
                    if (code.Code == Code.Newobj || method.ReturnType.MetadataType != MetadataType.Void) stack.Push(answer);
                    return;
            }
            if (VariableOf(instruction) is int variable)
            {
                if (code.Name.StartsWith("ld", StringComparison.Ordinal)) stack.Push(variables.TryGetValue(variable, out var known) ? known : null);
                else Store(variables, variable, Pop());
                return;
            }
            if (code.StackBehaviourPop == StackBehaviour.PopAll) stack.Clear();
            for (var count = Pops(instruction); count > 0; count--) Pop();
            if (code.StackBehaviourPush != StackBehaviour.Push0) stack.Push(null);
        }

        /// <summary>A variable that gets values of two kinds is not known.</summary>
        static void Store(Dictionary<int, object> variables, int variable, object value)
        {
            if (value == Nothing) return;
            variables[variable] = !variables.TryGetValue(variable, out var before) || (before is Row one && value is Row other && one.Table == other.Table) ? value : null;
        }

        static int? VariableOf(Instruction instruction)
        {
            if (instruction.Operand is VariableDefinition variable) return instruction.OpCode.Name.StartsWith("ldloca", StringComparison.Ordinal) ? (int?)null : variable.Index;
            var name = instruction.OpCode.Name;
            return name.StartsWith("ldloc.", StringComparison.Ordinal) || name.StartsWith("stloc.", StringComparison.Ordinal) ? name[6] - '0' : (int?)null;
        }

        static int Pops(Instruction instruction)
        {
            switch (instruction.OpCode.StackBehaviourPop)
            {
                case StackBehaviour.Pop0:
                case StackBehaviour.PopAll:
                    return 0;
                case StackBehaviour.Pop1:
                case StackBehaviour.Popi:
                case StackBehaviour.Popref:
                    return 1;
                case StackBehaviour.Varpop:
                    // What is left are ret, which ends the method, and calli, which C# does not write.
                    return 0;
                case StackBehaviour.Popi_popi_popi:
                case StackBehaviour.Popref_popi_popi:
                case StackBehaviour.Popref_popi_popi8:
                case StackBehaviour.Popref_popi_popr4:
                case StackBehaviour.Popref_popi_popr8:
                case StackBehaviour.Popref_popi_popref:
                    return 3;
                default:
                    return 2;
            }
        }

        /// <returns>What is known about the answer.</returns>
        object Call(MethodReference method, Row self, List<object> values, Name place)
        {
            // Such as ToEntity<Account>().
            foreach (var argument in (method as GenericInstanceMethod)?.GenericArguments.Select(RowOf) ?? new Row[0]) Table(argument?.Table, null, place);
            if (ReadProperty(method, place) is string own)
            {
                if (method.Name != ".ctor") return RowOf(method.ReturnType);
                // A class that inherits calls the constructor on itself.
                if (self != null) self.Table = own;
                return self;
            }
            if (IsCollection(method.DeclaringType))
            {
                if (self == null) return null;
                foreach (var each in values.FirstOrDefault() as List<object> ?? values.Take(1))
                    if (each is Row part) part.Join(self);
                    else Column(each, self, place);
                return null;
            }
            if (!method.DeclaringType.Namespace.StartsWith(Sdk, StringComparison.Ordinal)) return RowOf(method.ReturnType);
            var texts = method.Parameters.TakeWhile(parameter => parameter.ParameterType.MetadataType == MetadataType.String).Count();
            var first = values.FirstOrDefault();
            switch (method.DeclaringType.Name + "." + method.Name)
            {
                case "Entity..ctor":
                case "EntityReference..ctor":
                    // Its alternate keys.
                    if (values.Count == 2) (values[1] as Row)?.Join(self);
                    goto case "QueryExpression..ctor";
                case "QueryExpression..ctor":
                case "QueryByAttribute..ctor":
                case "Entity.set_LogicalName":
                case "EntityReference.set_LogicalName":
                case "QueryExpression.set_EntityName":
                case "QueryByAttribute.set_EntityName":
                case "LinkEntity.set_LinkToEntityName":
                    if (texts > 0) Table(first, self, place);
                    // The second text is a column of an alternate key.
                    if (texts > 1) Column(values[1], self, place);
                    return self;
                case "IOrganizationService.Retrieve":
                    var row = new Row();
                    Table(first, row, place);
                    (values[2] as Row)?.Join(row);
                    return row;
                case "IOrganizationService.Delete":
                case "IOrganizationService.Associate":
                case "IOrganizationService.Disassociate":
                    Table(first, new Row(), place);
                    return null;
                case "OrganizationServiceContext.CreateQuery" when texts == 1:
                    Table(first, null, place);
                    return null;
                case "LinkEntity..ctor" when texts == 4:
                    Table(first, self?.From, place);
                    Column(values[2], self?.From, place);
                    Table(values[1], self, place);
                    Column(values[3], self, place);
                    return self;
                case "LinkEntity.set_LinkFromEntityName":
                    Table(first, self?.From, place);
                    return null;
                case "LinkEntity.set_LinkFromAttributeName":
                    Column(first, self?.From, place);
                    return null;
                case "ConditionExpression.set_EntityName":
                case "OrderExpression.set_EntityName":
                    if (self != null) self.IsOfLink = first != Nothing;
                    return null;
                case "QueryExpression.AddLink":
                case "LinkEntity.AddLink":
                    if (texts != 3) return first;
                    var link = new Row();
                    Table(first, link, place);
                    Column(values[1], self, place);
                    Column(values[2], link, place);
                    return link;
                case "FilterExpression.AddCondition":
                case "ConditionExpression..ctor":
                    // With two texts the first one is the alias of a link.
                    if (texts > 0) Column(values[texts - 1], texts > 1 ? null : self, place);
                    else (first as Row)?.Join(self);
                    return self;
                case "FilterExpression.AddFilter" when first is Row filter:
                    filter.Join(self);
                    return self;
                case "ColumnSet..ctor":
                case "ColumnSet.AddColumns":
                    foreach (var column in first as List<object> ?? new List<object>()) Column(column, self, place);
                    return self;
                case "Entity.GetAttributeValue" when IsAlias(method):
                case "Entity.TryGetAttributeValue" when IsAlias(method):
                    return null;
                case "Entity.get_Item":
                case "Entity.set_Item":
                case "Entity.Contains":
                case "Entity.GetAttributeValue":
                case "Entity.SetAttributeValue":
                case "Entity.TryGetAttributeValue":
                case "Entity.GetFormattedAttributeValue":
                case "ColumnSet.AddColumn":
                case "QueryByAttribute.AddOrder":
                case "QueryByAttribute.AddAttributeValue":
                case "ConditionExpression.set_AttributeName":
                case "OrderExpression.set_AttributeName":
                case "LinkEntity.set_LinkToAttributeName":
                    Column(first, self, place);
                    return null;
                case "QueryExpression.AddOrder":
                case "OrderExpression..ctor":
                    // The fourth value is the alias of a link.
                    Column(first, values.Count == 4 && values[3] != Nothing ? null : self, place);
                    return self;
                case "Entity.set_Attributes":
                case "Entity.set_KeyAttributes":
                case "EntityReference.set_KeyAttributes":
                case "QueryExpression.set_ColumnSet":
                case "QueryByAttribute.set_ColumnSet":
                case "QueryExpression.set_Criteria":
                case "LinkEntity.set_Columns":
                case "LinkEntity.set_LinkCriteria":
                    (first as Row)?.Join(self);
                    return null;
                case "AttributeCollection..ctor":
                case "KeyAttributeCollection..ctor":
                case "LinkEntity..ctor":
                case "FilterExpression..ctor":
                case "Entity.get_Attributes":
                case "Entity.get_FormattedValues":
                case "Entity.get_KeyAttributes":
                case "Entity.ToEntityReference":
                case "EntityReference.get_KeyAttributes":
                case "QueryExpression.get_ColumnSet":
                case "QueryExpression.get_Criteria":
                case "QueryExpression.get_Orders":
                case "QueryByAttribute.get_ColumnSet":
                case "QueryByAttribute.get_Attributes":
                case "LinkEntity.get_Columns":
                case "LinkEntity.get_LinkCriteria":
                case "LinkEntity.get_Orders":
                case "ColumnSet.get_Columns":
                case "FilterExpression.get_Conditions":
                case "FilterExpression.get_Filters":
                case "FilterExpression.AddFilter":
                    return self;
                case "Entity.ToEntity":
                    var type = ((GenericInstanceMethod)method).GenericArguments[0];
                    return TableOf(type.Resolve()) is string table ? new Row { Table = table } : self;
            }
            return null;
        }

        /// <summary>The lists of the SDK: their methods are declared on a type of the SDK or on the one of .NET below it.</summary>
        static bool IsCollection(TypeReference type) => type.Name.StartsWith("DataCollection", StringComparison.Ordinal) || type.FullName.StartsWith("System.Collections.ObjectModel.Collection`1", StringComparison.Ordinal);

        /// <summary>No column holds such a value, only what a query calls its answer.</summary>
        static bool IsAlias(MethodReference method) => (method as GenericInstanceMethod)?.GenericArguments[0].Name == "AliasedValue";

        /// <summary>A record of an early-bound class, otherwise null.</summary>
        static Row RowOf(TypeReference type) => !type.IsGenericParameter && TableOf(type.Resolve()) is string table ? new Row { Table = table } : null;

        void Table(object name, Row row, Name place)
        {
            if (!(name is string text) || !Add("table", text, null, place)) return;
            if (row != null) row.Table = text;
        }

        void Column(object name, Row row, Name place)
        {
            if (name is string text) Add("column", text, row, place);
        }

        /// <returns>False when it is not a name: put together later, or the column of a link behind its alias.</returns>
        bool Add(string kind, string text, Row row, Name place)
        {
            if (!Regex.IsMatch(text, "^[A-Za-z_][A-Za-z0-9_]*$")) return false;
            found.Add(new Found { Name = new Name { Kind = kind, Text = text, Method = place.Method, File = place.File, Line = place.Line }, Row = row });
            return true;
        }

        /// <summary>Reads a query in FetchXML. One that is put together from several texts stays unread.</summary>
        void ReadFetch(string text, Name place)
        {
            if (text.IndexOf("<fetch", StringComparison.OrdinalIgnoreCase) < 0) return;
            XElement fetch;
            try { fetch = XElement.Parse(text); }
            catch (XmlException) { return; }
            var before = found.Count;
            foreach (var entity in fetch.Elements("entity")) ReadFetch(entity, null, place);
            foreach (var each in found.Skip(before)) each.IsInFetch = true;
        }

        void ReadFetch(XElement entity, Row outer, Name place)
        {
            var row = new Row();
            Table((string)entity.Attribute("name"), row, place);
            Column((string)entity.Attribute("from"), row, place);
            Column((string)entity.Attribute("to"), outer, place);
            ReadParts(entity, row, place);
        }

        void ReadParts(XElement parent, Row row, Name place)
        {
            foreach (var element in parent.Elements())
            {
                if ((string)element.Attribute("alias") is string alias) aliases.Add(alias);
                switch (element.Name.LocalName)
                {
                    case "attribute":
                        Column((string)element.Attribute("name"), row, place);
                        break;
                    case "order":
                    case "condition":
                        var of = element.Attribute("entityname") == null ? row : null;
                        Column((string)element.Attribute("attribute"), of, place);
                        Column((string)element.Attribute("valueof"), of, place);
                        break;
                    case "link-entity":
                        ReadFetch(element, row, place);
                        break;
                    default:
                        ReadParts(element, row, place);
                        break;
                }
            }
        }

        /// <returns>The table when it is a member of an early-bound class. The column of a property is noted.</returns>
        string ReadProperty(MethodReference method, Name place)
        {
            if (method.DeclaringType.Namespace.StartsWith(Sdk, StringComparison.Ordinal) || !(method.Resolve() is MethodDefinition member) || !(TableOf(member.DeclaringType) is string table)) return null;
            if (member.IsConstructor) Add("table", table, null, place);
            var property = member.DeclaringType.Properties.FirstOrDefault(each => each.GetMethod == member || each.SetMethod == member);
            if (property != null) Column(NameIn(property, "AttributeLogicalNameAttribute"), new Row { Table = table }, place);
            return table;
        }

        /// <summary>Of an early-bound class, otherwise null.</summary>
        static string TableOf(TypeDefinition type) => type == null ? null : NameIn(type, "EntityLogicalNameAttribute");

        static string NameIn(ICustomAttributeProvider holder, string attribute) =>
            holder.CustomAttributes.FirstOrDefault(each => each.AttributeType.Name == attribute)?.ConstructorArguments[0].Value as string;
    }
}
