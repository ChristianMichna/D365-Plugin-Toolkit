using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Mono.Cecil;
using Mono.Cecil.Cil;
using Mono.Cecil.Rocks;

namespace PluginToolkit
{
    /// <summary>
    /// Weaves one method. Everything the PDB says goes by the old offsets of the instructions, which stay on them until the
    /// build is written.
    /// </summary>
    sealed class MethodWeaver
    {
        readonly MethodDefinition method;
        readonly MethodBody body;
        readonly ProbeCalls probe;
        readonly ILProcessor il;
        readonly VariableDefinition frame;
        readonly bool isStateMachine;
        readonly List<ScopeDebugInformation> scopes;
        readonly List<StateMachineScope> stateScopes;
        /// <summary>The numbers of the variables, and where the code writes them.</summary>
        readonly ILookup<int, int> writes;
        readonly Dictionary<string, int> fieldWrites;
        readonly List<int> resumes;

        public MethodWeaver(MethodDefinition method, ProbeCalls probe)
        {
            this.method = method;
            this.probe = probe;
            body = method.Body;
            body.SimplifyMacros();
            il = body.GetILProcessor();
            frame = new VariableDefinition(method.Module.TypeSystem.Int32);
            isStateMachine = method.Name == "MoveNext" && IsOfCompiler(method.DeclaringType);
            scopes = method.DebugInformation.GetScopes().Where(scope => scope.HasVariables).ToList();
            stateScopes = method.CustomDebugInformations.OfType<StateMachineScopeDebugInformation>().SelectMany(found => found.Scopes).ToList();
            writes = body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Stloc || instruction.OpCode == OpCodes.Ldloca)
                .ToLookup(instruction => ((VariableDefinition)instruction.Operand).Index, instruction => instruction.Offset);
            fieldWrites = FirstFieldWrites(method);
            resumes = isStateMachine ? Resumes(body) : new List<int>();
        }

        /// <param name="number">The number of the method in the recording.</param>
        public void Weave(List<SequencePoint> lines, int number)
        {
            var starts = body.Instructions.ToDictionary(instruction => instruction.Offset);
            var first = body.Instructions[0];
            body.Variables.Add(frame);
            body.InitLocals = true;

            var moved = new Dictionary<Instruction, Instruction>();
            foreach (var point in lines.GroupBy(line => line.Offset).Select(same => same.First()))
                if (starts.TryGetValue(point.Offset, out var at)) moved[at] = Insert(BeforeLine(point), at);
            foreach (var end in body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Ret).ToList())
            {
                var leave = Insert(new[] { il.Create(OpCodes.Ldloc, frame), il.Create(OpCodes.Call, probe.Leave) }, end);
                if (!moved.ContainsKey(end)) moved[end] = leave;
            }
            Redirect(moved);
            Insert(Begin(number), moved.TryGetValue(first, out var start) ? start : first);
            body.OptimizeMacros();
        }

        /// <returns>The first of the instructions.</returns>
        Instruction Insert(IEnumerable<Instruction> added, Instruction before)
        {
            var all = added.ToList();
            foreach (var instruction in all) il.InsertBefore(before, instruction);
            return all[0];
        }

        IEnumerable<Instruction> Begin(int number)
        {
            var begin = new List<Instruction> { il.Create(OpCodes.Ldc_I4, number), il.Create(OpCodes.Call, probe.Enter), il.Create(OpCodes.Stloc, frame) };
            // The parameters of a state machine are fields of it.
            if (isStateMachine) return begin;
            var type = method.DeclaringType;
            if (method.HasThis && !method.IsConstructor && !IsOfCompiler(type) && !type.IsValueType && type.Fields.Any(field => !field.IsStatic))
                begin.AddRange(Value("this", il.Create(OpCodes.Ldarg, body.ThisParameter), type));
            foreach (var parameter in method.Parameters.Where(parameter => CanBox(parameter.ParameterType)))
                begin.AddRange(Value(parameter.Name, il.Create(OpCodes.Ldarg, parameter), parameter.ParameterType));
            return begin;
        }

        IEnumerable<Instruction> BeforeLine(SequencePoint point)
        {
            var offset = point.Offset;
            var added = new List<Instruction>();
            var unset = string.Concat(fieldWrites.Where(field => field.Value >= offset || !IsInStateScope(field.Key, offset)).Select(field => field.Key));
            if (method.HasThis && (isStateMachine || IsHolder(method.DeclaringType))) added.AddRange(OwnFields(unset));
            foreach (var scope in scopes.Where(scope => scope.Start.Offset < offset && (scope.End.IsEndOfMethod || scope.End.Offset > offset)))
                foreach (var known in scope.Variables.Where(known => HasValue(known.Index, offset)))
                {
                    var variable = body.Variables[known.Index];
                    if (IsHolder(variable.VariableType)) added.AddRange(Hoisted(il.Create(OpCodes.Ldloc, variable), variable.VariableType, unset));
                    else if (!known.IsDebuggerHidden && CanBox(variable.VariableType)) added.AddRange(Value(known.Name, il.Create(OpCodes.Ldloc, variable), variable.VariableType));
                }
            added.Add(il.Create(OpCodes.Ldloc, frame));
            added.Add(il.Create(OpCodes.Ldc_I4, point.StartLine));
            added.Add(il.Create(OpCodes.Call, IsInFilter(offset) ? probe.Filter : probe.Line));
            return added;
        }

        /// <summary>
        /// Before the first line that writes to it, a variable only holds nonsense. This goes by the order in the file, so in the
        /// second branch of an "if" it can still do.
        /// </summary>
        bool HasValue(int variable, int offset)
        {
            var resumed = resumes.Where(resume => resume <= offset).DefaultIfEmpty(-1).Max();
            return writes[variable].Any(write => write < offset && write > resumed);
        }

        /// <summary>
        /// Where a state machine goes on after it has waited. That is a new call of the method, so the variables that are not
        /// kept in fields are empty again. To wait it notes a state from zero up, and to go on one below zero.
        /// </summary>
        static List<int> Resumes(MethodBody body)
        {
            var resumes = new List<int>();
            var isWaiting = false;
            foreach (var instruction in body.Instructions.Where(instruction => instruction.OpCode == OpCodes.Stfld && ((FieldReference)instruction.Operand).Name == "<>1__state"))
            {
                var value = instruction.Previous;
                // An async method keeps the state in a variable too.
                while (value.OpCode == OpCodes.Stloc || value.OpCode == OpCodes.Dup) value = value.Previous;
                var goesOn = value.OpCode == OpCodes.Ldc_I4 && (int)value.Operand < 0;
                if (isWaiting && goesOn) resumes.Add(instruction.Offset);
                isWaiting = !goesOn;
            }
            return resumes;
        }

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
        bool IsInStateScope(string field, int offset)
        {
            // The compiler numbers the variables of a state machine from one, in the order of their scopes.
            var number = Regex.Match(field, @">[58]__(\d+)\|$");
            if (!number.Success || int.Parse(number.Groups[1].Value) > stateScopes.Count) return true;
            var scope = stateScopes[int.Parse(number.Groups[1].Value) - 1];
            return scope.Start.Offset <= offset && (scope.End.IsEndOfMethod || offset < scope.End.Offset);
        }

        bool IsInFilter(int offset) =>
            body.ExceptionHandlers.Any(handler => handler.FilterStart != null && handler.FilterStart.Offset <= offset && handler.HandlerStart.Offset > offset);

        /// <summary>A branch to a line, or the edge of a try block, now has to come before the call that was put there.</summary>
        void Redirect(Dictionary<Instruction, Instruction> moved)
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

        IEnumerable<Instruction> Value(string name, Instruction load, TypeReference type)
        {
            yield return il.Create(OpCodes.Ldloc, frame);
            yield return il.Create(OpCodes.Ldstr, name);
            yield return load;
            if (type.IsValueType || type.IsGenericParameter) yield return il.Create(OpCodes.Box, type);
            yield return il.Create(OpCodes.Ldtoken, type);
            yield return il.Create(OpCodes.Call, probe.Value);
        }

        /// <summary>The variables in the object the method itself belongs to.</summary>
        IEnumerable<Instruction> OwnFields(string unset)
        {
            TypeReference self = method.DeclaringType;
            if (self.HasGenericParameters) self = self.MakeGenericInstanceType(self.GenericParameters.ToArray<TypeReference>());
            var load = il.Create(OpCodes.Ldarg, body.ThisParameter);
            var hoisted = Hoisted(load, self, unset).ToList();
            // In a struct, this is its address.
            if (self.IsValueType) hoisted.Insert(hoisted.IndexOf(load) + 1, il.Create(OpCodes.Ldobj, self));
            return hoisted;
        }

        IEnumerable<Instruction> Hoisted(Instruction load, TypeReference type, string unset)
        {
            yield return il.Create(OpCodes.Ldloc, frame);
            yield return load;
            if (type.IsValueType) yield return il.Create(OpCodes.Box, type);
            yield return unset.Length == 0 ? il.Create(OpCodes.Ldnull) : il.Create(OpCodes.Ldstr, unset);
            yield return il.Create(OpCodes.Call, probe.Hoisted);
        }

        static bool IsOfCompiler(TypeReference type) => type.Name[0] == '<';

        /// <summary>The compiler makes it for the variables a lambda or a local function uses. For the latter it is a struct.</summary>
        static bool IsHolder(TypeReference type) => Probe.IsHolder(type.Name);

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
    }

    /// <summary>The probe as a build refers to it.</summary>
    sealed class ProbeCalls
    {
        public readonly MethodReference Enter, Leave, Line, Filter, Value, Hoisted;

        public ProbeCalls(ModuleDefinition module)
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
