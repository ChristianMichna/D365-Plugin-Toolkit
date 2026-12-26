using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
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
            using (var assembly = AssemblyDefinition.ReadAssembly(new MemoryStream(build), reading))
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
                // The code is no longer what was signed.
                assembly.Name.HasPublicKey = false;
                assembly.Name.PublicKey = new byte[0];
                module.Attributes &= ~ModuleAttributes.StrongNameSigned;
                var woven = new MemoryStream();
                assembly.Write(woven);
                return woven.ToArray();
            }
        }

        static void Weave(MethodDefinition method, List<SequencePoint> lines, int number, Calls probe)
        {
            var body = method.Body;
            // Found by their old offsets, which are gone once something is inserted.
            var starts = body.Instructions.ToDictionary(instruction => instruction.Offset);
            var scopes = method.DebugInformation.GetScopes().Where(scope => scope.HasVariables).ToList();
            var first = body.Instructions[0];
            body.SimplifyMacros();
            var written = FirstWrites(body);
            var il = body.GetILProcessor();
            var frame = new VariableDefinition(method.Module.TypeSystem.Int32);
            body.Variables.Add(frame);
            body.InitLocals = true;

            var moved = new Dictionary<Instruction, Instruction>();
            foreach (var point in lines.GroupBy(line => line.Offset).Select(same => same.First()))
            {
                if (!starts.TryGetValue(point.Offset, out var at)) continue;
                var added = new List<Instruction>();
                if (HoldsVariables(method)) added.AddRange(Holder(il, method, frame, probe));
                foreach (var scope in scopes.Where(scope => scope.Start.Offset < point.Offset && (scope.End.IsEndOfMethod || scope.End.Offset > point.Offset)))
                    // Before it has got a value, a variable only holds nonsense.
                    foreach (var variable in scope.Variables.Where(variable => written.TryGetValue(variable.Index, out var offset) && offset < point.Offset))
                        added.AddRange(Read(il, body.Variables[variable.Index], variable, frame, probe));
                added.Add(il.Create(OpCodes.Ldloc, frame));
                added.Add(il.Create(OpCodes.Ldc_I4, point.StartLine));
                added.Add(il.Create(OpCodes.Call, probe.Line));
                foreach (var instruction in added) il.InsertBefore(at, instruction);
                moved[at] = added[0];
            }
            Redirect(body, moved);

            var before = moved.TryGetValue(first, out var start) ? start : first;
            var entry = new List<Instruction> { il.Create(OpCodes.Ldc_I4, number), il.Create(OpCodes.Call, probe.Enter), il.Create(OpCodes.Stloc, frame) };
            if (!HoldsVariables(method))
            {
                if (method.HasThis && !method.IsConstructor && !method.DeclaringType.IsValueType && method.DeclaringType.Fields.Any(field => !field.IsStatic))
                    entry.AddRange(Value(il, "this", il.Create(OpCodes.Ldarg, body.ThisParameter), method.DeclaringType, frame, probe));
                foreach (var parameter in method.Parameters.Where(parameter => CanBox(parameter.ParameterType)))
                    entry.AddRange(Value(il, parameter.Name, il.Create(OpCodes.Ldarg, parameter), parameter.ParameterType, frame, probe));
            }
            foreach (var instruction in entry) il.InsertBefore(before, instruction);
            body.OptimizeMacros();
        }

        /// <summary>Where the code first writes each variable, by the number of the variable.</summary>
        static Dictionary<int, int> FirstWrites(MethodBody body) =>
            body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Stloc || instruction.OpCode == OpCodes.Ldloca)
                .GroupBy(instruction => ((VariableDefinition)instruction.Operand).Index).ToDictionary(writes => writes.Key, writes => writes.Min(instruction => instruction.Offset));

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

        static IEnumerable<Instruction> Read(ILProcessor il, VariableDefinition variable, VariableDebugInformation known, VariableDefinition frame, Calls probe)
        {
            if (Probe.IsHolder(variable.VariableType.Name))
                return new[] { il.Create(OpCodes.Ldloc, frame), il.Create(OpCodes.Ldloc, variable), il.Create(OpCodes.Call, probe.Hoisted) };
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

        /// <summary>The body of a lambda, an iterator or an async method: its variables are fields of its own object.</summary>
        static bool HoldsVariables(MethodDefinition method) => method.HasThis && (Probe.IsHolder(method.DeclaringType.Name) || IsStateMachine(method));

        static bool IsStateMachine(MethodDefinition method) => method.Name == "MoveNext" && method.DeclaringType.Name.StartsWith("<", StringComparison.Ordinal);

        static IEnumerable<Instruction> Holder(ILProcessor il, MethodDefinition method, VariableDefinition frame, Calls probe)
        {
            yield return il.Create(OpCodes.Ldloc, frame);
            yield return il.Create(OpCodes.Ldarg, method.Body.ThisParameter);
            if (method.DeclaringType.IsValueType)
            {
                TypeReference self = method.DeclaringType;
                if (self.HasGenericParameters) self = self.MakeGenericInstanceType(self.GenericParameters.ToArray<TypeReference>());
                yield return il.Create(OpCodes.Ldobj, self);
                yield return il.Create(OpCodes.Box, self);
            }
            yield return il.Create(OpCodes.Call, probe.Hoisted);
        }

        /// <summary>References, pointers and types that only live on the stack cannot become an object.</summary>
        static bool CanBox(TypeReference type)
        {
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
            public readonly MethodReference Enter, Line, Value, Hoisted;

            public Calls(ModuleDefinition module)
            {
                MethodReference Import(string name) => module.ImportReference(typeof(Probe).GetMethod(name));
                Enter = Import(nameof(Probe.Enter));
                Line = Import(nameof(Probe.Line));
                Value = Import(nameof(Probe.Value));
                Hoisted = Import(nameof(Probe.Hoisted));
            }
        }
    }
}
