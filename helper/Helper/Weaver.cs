using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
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
                var probe = new Calls(module);
                foreach (var method in module.GetTypes().SelectMany(type => type.Methods).Where(method => method.HasBody).ToList())
                {
                    var lines = method.DebugInformation.SequencePoints.Where(point => !point.IsHidden).ToList();
                    if (lines.Count == 0) continue;
                    Weave(method, lines, methods.Count, probe);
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

        static void Weave(MethodDefinition method, List<SequencePoint> lines, int number, Calls probe)
        {
            var body = method.Body;
            // Found by their old offsets, which are gone once something is inserted.
            var starts = body.Instructions.ToDictionary(instruction => instruction.Offset);
            var scopes = method.DebugInformation.GetScopes().Where(scope => scope.HasVariables).ToList();
            var first = body.Instructions[0];
            body.SimplifyMacros();
            var written = Writes(body);
            var resumes = Resumes(method);
            var fields = FirstFieldWrites(method);
            var stateScopes = method.CustomDebugInformations.OfType<StateMachineScopeDebugInformation>().SelectMany(found => found.Scopes).ToList();
            var il = body.GetILProcessor();
            var frame = new VariableDefinition(method.Module.TypeSystem.Int32);
            body.Variables.Add(frame);
            body.InitLocals = true;

            var moved = new Dictionary<Instruction, Instruction>();
            foreach (var point in lines.GroupBy(line => line.Offset).Select(same => same.First()))
            {
                if (!starts.TryGetValue(point.Offset, out var at)) continue;
                var added = new List<Instruction>();
                var resumed = resumes.Where(offset => offset <= point.Offset).DefaultIfEmpty(-1).Max();
                var unset = string.Concat(fields.Where(field => field.Value >= point.Offset || !IsInScope(field.Key, point.Offset, stateScopes)).Select(field => field.Key));
                if (method.HasThis && (IsHolder(method.DeclaringType) || IsStateMachine(method))) added.AddRange(Holder(il, method, frame, unset, probe));
                foreach (var scope in scopes.Where(scope => scope.Start.Offset < point.Offset && (scope.End.IsEndOfMethod || scope.End.Offset > point.Offset)))
                    // Before it has got a value, a variable only holds nonsense.
                    foreach (var variable in scope.Variables.Where(variable => written.Any(write => write.Key == variable.Index && write.Value < point.Offset && write.Value > resumed)))
                        added.AddRange(Read(il, body.Variables[variable.Index], variable, frame, unset, probe));
                added.Add(il.Create(OpCodes.Ldloc, frame));
                added.Add(il.Create(OpCodes.Ldc_I4, point.StartLine));
                added.Add(il.Create(OpCodes.Call, IsInFilter(body, point.Offset) ? probe.Filter : probe.Line));
                foreach (var instruction in added) il.InsertBefore(at, instruction);
                moved[at] = added[0];
            }
            foreach (var end in body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Ret).ToList())
            {
                var leave = il.Create(OpCodes.Ldloc, frame);
                il.InsertBefore(end, leave);
                il.InsertBefore(end, il.Create(OpCodes.Call, probe.Leave));
                if (!moved.ContainsKey(end)) moved[end] = leave;
            }
            Redirect(body, moved);

            var before = moved.TryGetValue(first, out var start) ? start : first;
            var entry = new List<Instruction> { il.Create(OpCodes.Ldc_I4, number), il.Create(OpCodes.Call, probe.Enter), il.Create(OpCodes.Stloc, frame) };
            // Those of a state machine are fields of it.
            if (!IsStateMachine(method))
            {
                if (method.HasThis && !method.IsConstructor && !IsHolder(method.DeclaringType) && !method.DeclaringType.IsValueType && method.DeclaringType.Fields.Any(field => !field.IsStatic))
                    entry.AddRange(Value(il, "this", il.Create(OpCodes.Ldarg, body.ThisParameter), method.DeclaringType, frame, probe));
                foreach (var parameter in method.Parameters.Where(parameter => CanBox(parameter.ParameterType)))
                    entry.AddRange(Value(il, parameter.Name, il.Create(OpCodes.Ldarg, parameter), parameter.ParameterType, frame, probe));
            }
            foreach (var instruction in entry) il.InsertBefore(before, instruction);
            body.OptimizeMacros();
        }

        /// <summary>
        /// Where a state machine goes on after it has waited: there it takes its state back. That is a new call of the method,
        /// so the variables that are not kept in fields are empty again.
        /// </summary>
        static List<int> Resumes(MethodDefinition method) =>
            !IsStateMachine(method) ? new List<int>() : method.Body.Instructions
                .Where(instruction => instruction.OpCode == OpCodes.Stfld && ((FieldReference)instruction.Operand).Name == "<>1__state" && IsMinusOne(instruction.Previous))
                .Select(instruction => instruction.Offset).ToList();

        /// <summary>An async method keeps the state in a variable too.</summary>
        static bool IsMinusOne(Instruction value)
        {
            while (value.OpCode == OpCodes.Stloc || value.OpCode == OpCodes.Dup) value = value.Previous;
            return value.OpCode == OpCodes.Ldc_I4 && (int)value.Operand == -1;
        }

        /// <summary>The numbers of the variables, and where the code writes them.</summary>
        static List<KeyValuePair<int, int>> Writes(MethodBody body) =>
            body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Stloc || instruction.OpCode == OpCodes.Ldloca)
                .Select(instruction => new KeyValuePair<int, int>(((VariableDefinition)instruction.Operand).Index, instruction.Offset)).ToList();

        /// <summary>
        /// Where the code first writes the variables that live in an object of the compiler, by the key of their field. What is there before the
        /// method begins is left out: the parameters of a state machine, and all that a lambda shares with its method.
        /// </summary>
        static Dictionary<string, int> FirstFieldWrites(MethodDefinition method) =>
            method.Body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Stfld || instruction.OpCode == OpCodes.Ldflda)
                .Select(instruction => new { instruction.Offset, Field = (FieldReference)instruction.Operand })
                .Where(write => write.Field.DeclaringType.Name[0] == '<' && (write.Field.Name[0] == '<' || write.Field.DeclaringType.Name != method.DeclaringType.Name))
                .GroupBy(write => Probe.Key(write.Field.DeclaringType.Name, write.Field.Name)).ToDictionary(writes => writes.Key, writes => writes.Min(write => write.Offset));

        /// <summary>A variable of a loop is written before the condition of the loop in the file, but not on the first way there.</summary>
        static bool IsInScope(string field, int offset, List<StateMachineScope> scopes)
        {
            // The compiler numbers the variables of a state machine from one, in the order of their scopes.
            var number = Regex.Match(field, @">[58]__(\d+)\|$");
            if (!number.Success || int.Parse(number.Groups[1].Value) > scopes.Count) return true;
            var scope = scopes[int.Parse(number.Groups[1].Value) - 1];
            return scope.Start.Offset <= offset && (scope.End.IsEndOfMethod || offset < scope.End.Offset);
        }

        static bool IsInFilter(MethodBody body, int offset) =>
            body.ExceptionHandlers.Any(handler => handler.FilterStart != null && handler.FilterStart.Offset <= offset && handler.HandlerStart.Offset > offset);

        /// <summary>A branch to a line, or the edge of a try block, now has to come before the call that was put there.</summary>
        static void Redirect(MethodBody body, Dictionary<Instruction, Instruction> moved)
        {
            Instruction New(Instruction old) => old != null && moved.TryGetValue(old, out var target) ? target : old;
            foreach (var instruction in body.Instructions)
            {
                if (instruction.Operand is Instruction target) instruction.Operand = New(target);
                if (instruction.Operand is Instruction[] targets) instruction.Operand = targets.Select(New).ToArray();
            }
            foreach (var handler in body.ExceptionHandlers)
            {
                handler.TryStart = New(handler.TryStart);
                handler.TryEnd = New(handler.TryEnd);
                handler.FilterStart = New(handler.FilterStart);
                handler.HandlerStart = New(handler.HandlerStart);
                handler.HandlerEnd = New(handler.HandlerEnd);
            }
        }

        static IEnumerable<Instruction> Read(ILProcessor il, VariableDefinition variable, VariableDebugInformation known, VariableDefinition frame, string unset, Calls probe)
        {
            if (IsHolder(variable.VariableType)) return Hoisted(il, il.Create(OpCodes.Ldloc, variable), variable.VariableType, frame, unset, probe);
            return known.IsDebuggerHidden || !CanBox(variable.VariableType)
                ? new Instruction[0]
                : Value(il, known.Name, il.Create(OpCodes.Ldloc, variable), variable.VariableType, frame, probe);
        }

        static IEnumerable<Instruction> Value(ILProcessor il, string name, Instruction load, TypeReference type, VariableDefinition frame, Calls probe)
        {
            yield return il.Create(OpCodes.Ldloc, frame);
            yield return il.Create(OpCodes.Ldstr, name);
            yield return load;
            if (type.IsValueType || type.IsGenericParameter) yield return il.Create(OpCodes.Box, type);
            yield return il.Create(OpCodes.Ldtoken, type);
            yield return il.Create(OpCodes.Call, probe.Value);
        }

        /// <summary>The compiler makes it for the variables a lambda or a local function uses. For the latter it is a struct.</summary>
        static bool IsHolder(TypeReference type) => Probe.IsHolder(type.Name);

        /// <summary>The body of an iterator or an async method.</summary>
        static bool IsStateMachine(MethodDefinition method) => method.Name == "MoveNext" && method.DeclaringType.Name.StartsWith("<", StringComparison.Ordinal);

        /// <summary>The object the method itself belongs to.</summary>
        static IEnumerable<Instruction> Holder(ILProcessor il, MethodDefinition method, VariableDefinition frame, string unset, Calls probe)
        {
            TypeReference self = method.DeclaringType;
            if (self.HasGenericParameters) self = self.MakeGenericInstanceType(self.GenericParameters.ToArray<TypeReference>());
            var load = il.Create(OpCodes.Ldarg, method.Body.ThisParameter);
            var hoisted = Hoisted(il, load, self, frame, unset, probe).ToList();
            // In a struct, this is its address.
            if (self.IsValueType) hoisted.Insert(hoisted.IndexOf(load) + 1, il.Create(OpCodes.Ldobj, self));
            return hoisted;
        }

        static IEnumerable<Instruction> Hoisted(ILProcessor il, Instruction load, TypeReference type, VariableDefinition frame, string unset, Calls probe)
        {
            yield return il.Create(OpCodes.Ldloc, frame);
            yield return load;
            if (type.IsValueType) yield return il.Create(OpCodes.Box, type);
            yield return unset.Length == 0 ? il.Create(OpCodes.Ldnull) : il.Create(OpCodes.Ldstr, unset);
            yield return il.Create(OpCodes.Call, probe.Hoisted);
        }

        /// <summary>References, pointers and types that only live on the stack cannot become an object.</summary>
        static bool CanBox(TypeReference type)
        {
            // An "in" parameter of an interface is such a reference with a note on it.
            if (type is IModifierType noted) return CanBox(noted.ElementType);
            if (type.IsByReference || type.IsPointer || type.IsPinned || type.IsFunctionPointer) return false;
            if (!type.IsValueType) return true;
            if (type.FullName.StartsWith("System.Span`1", StringComparison.Ordinal) || type.FullName.StartsWith("System.ReadOnlySpan`1", StringComparison.Ordinal)) return false;
            return !(type is TypeDefinition own) || own.CustomAttributes.All(attribute => attribute.AttributeType.Name != "IsByRefLikeAttribute");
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

        sealed class Calls
        {
            public readonly MethodReference Enter, Leave, Line, Filter, Value, Hoisted;

            public Calls(ModuleDefinition module)
            {
                MethodReference Import(string name) => module.ImportReference(typeof(Probe).GetMethod(name));
                Enter = Import(nameof(Probe.Enter));
                Leave = Import(nameof(Probe.Leave));
                Line = Import(nameof(Probe.Line));
                Filter = Import(nameof(Probe.Filter));
                Value = Import(nameof(Probe.Value));
                Hoisted = Import(nameof(Probe.Hoisted));
            }
        }
    }
}
