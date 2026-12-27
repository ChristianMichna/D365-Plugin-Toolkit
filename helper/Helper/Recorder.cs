using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Runtime.ExceptionServices;
using System.Threading;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>Lets a run on the computer of the user wait before a line. It stops the thread of the code by not coming back.</summary>
    interface IDebugger
    {
        /// <param name="frames">The calls that are open on this thread, the innermost first.</param>
        void Before(Recorder recorder, IEnumerable<int> frames, Method method, int line);
    }

    /// <summary>Something of the tool, not of the code, keeps the run from going on. It ends at the next line, even when the code catches this.</summary>
    sealed class RunEndedException : Exception
    {
        public RunEndedException(string message) : base(message) { }
    }

    /// <summary>
    /// Writes down one run. An event is a list that starts with its kind. A frame is one call of a method, 0 where no code of the
    /// build is running. Times are in ms.
    /// <code>
    /// "e", frame, method                                               a method begins
    /// "l", frame, line, time                                           a line is next
    /// "v", frame, name, type, text                                     a variable has a new value
    /// "c", frame, message, table, request, answer, error, start, duration   a call of the environment
    /// "t", frame, text                                                 a trace
    /// "x", frame, type, message                                        an exception is thrown
    /// "skip", count                                                    so many events are left out here, what stays of them follows
    /// "novalues"                                                       from here on variables are not read any more
    /// </code>
    /// </summary>
    public sealed class Recorder
    {
        static readonly AsyncLocal<Recorder> Active = new AsyncLocal<Recorder>();
        /// <summary>Set while the recorder itself works on this thread, whose own exceptions are nobody's business.</summary>
        [ThreadStatic] static bool busy;

        /// <summary>The run on this thread or in this chain of tasks. Null when woven code runs on after its run has ended.</summary>
        internal static Recorder Current => !busy && Active.Value is Recorder recorder && !recorder.ended ? recorder : null;

        /// <summary>Dataverse stops a call after two minutes and would throw the recording away. An endless loop ends here instead.</summary>
        internal static readonly TimeSpan Longest = TimeSpan.FromSeconds(100);
        static readonly TimeSpan LongestReading = TimeSpan.FromSeconds(20);

        readonly EventLog log = new EventLog();
        readonly Stopwatch clock = new Stopwatch();
        readonly Stopwatch reading = new Stopwatch();
        /// <summary>The frames each thread is in, the last one on top. A later frame has a higher number.</summary>
        readonly ThreadLocal<Stack<int>> open = new ThreadLocal<Stack<int>>(() => new Stack<int>());
        readonly Dictionary<int, Frame> last = new Dictionary<int, Frame>();
        readonly ConditionalWeakTable<Exception, object[]> thrown = new ConditionalWeakTable<Exception, object[]>();
        readonly List<Method> methods;
        readonly TimeSpan longest;
        readonly IDebugger debugger;
        volatile bool ended;
        /// <summary>The error of a run that was stopped, even when the code has made nothing of it.</summary>
        volatile Exception stopped;
        int frames, paused;

        internal Recorder(List<Method> methods, TimeSpan? longest = null, IDebugger debugger = null)
        {
            this.methods = methods;
            this.longest = longest ?? Longest;
            this.debugger = debugger;
        }

        /// <summary>Stands in no recording, because an AI may read it.</summary>
        internal string Secret { get; set; }

        internal IDisposable Start()
        {
            Active.Value = this;
            AppDomain.CurrentDomain.FirstChanceException += Thrown;
            clock.Start();
            return new Stop(this);
        }

        /// <summary>The recording so far. It can go on after that.</summary>
        internal Recording Finish(ParameterCollection outputs, Exception error, List<Output> target = null)
        {
            var hidden = new SecretText(Secret);
            lock (log)
            {
                error = stopped ?? error;
                var events = log.Take();
                foreach (var entry in events) hidden.Hide(entry);
                return new Recording
                {
                    DurationMs = clock.ElapsedMilliseconds,
                    Outputs = outputs.Select(output => new Output { Name = output.Key, Type = TypeName.Of(output.Value?.GetType()), Text = hidden.Hide(Quietly(() => ValueText.Of(output.Value, ValueText.Long))) }).ToList(),
                    Target = target?.Select(column => new Output { Name = column.Name, Type = column.Type, Text = hidden.Hide(column.Text) }).ToList() ?? new List<Output>(),
                    Error = error == null ? null : new Failure { Type = error.GetType().FullName, Message = hidden.Hide(Quietly(() => ValueText.Cut(error.Message, ValueText.Long))), At = PlaceOf(error, events) },
                    Methods = methods,
                    Events = events,
                };
            }
        }

        /// <summary>The method of a call, or null when the call has ended.</summary>
        internal Method MethodOf(int frame)
        {
            lock (log) return last.TryGetValue(frame, out var known) ? known.Method : null;
        }

        /// <summary>The frame this thread is in.</summary>
        int Inside => open.Value.Count == 0 ? 0 : open.Value.Peek();

        internal int Enter(int method)
        {
            lock (log)
            {
                log.Add(new object[] { "e", ++frames, method });
                last[frames] = new Frame(methods[method]);
                open.Value.Push(frames);
                return frames;
            }
        }

        internal void Leave(int frame)
        {
            lock (log) Close(frame);
        }

        /// <summary>This frame is over, and with it all it has called. One that an exception has ended does not say so itself.</summary>
        void Close(int frame)
        {
            var inside = open.Value;
            while (inside.Count > 0 && inside.Peek() >= frame)
            {
                var over = inside.Pop();
                last.Remove(over);
                log.End(over);
            }
        }

        internal void Line(int frame, int line, bool endsCalls = true)
        {
            if (stopped == null && clock.Elapsed > longest) stopped = new TimeoutException("The run was stopped because it took too long. Dataverse allows two minutes.");
            if (stopped != null) throw stopped;
            Frame known;
            lock (log)
            {
                if (endsCalls) Close(frame + 1);
                log.Add(new object[] { "l", frame, line, clock.ElapsedMilliseconds });
                // A line can have several places the PDB knows, like the head of a loop.
                if (debugger == null || !last.TryGetValue(frame, out known) || known.Line == line) return;
                known.Line = line;
            }
            busy = true;
            // Several threads can be here. The time counts again when none is.
            if (Interlocked.Increment(ref paused) == 1) clock.Stop();
            try { debugger.Before(this, open.Value, known.Method, line); }
            finally
            {
                if (Interlocked.Decrement(ref paused) == 0) clock.Start();
                busy = false;
            }
        }

        internal void Value(int frame, string name, object value, Type type)
        {
            if (reading.Elapsed > LongestReading) return;
            // A service of the tool stands in for several of the SDK. The code knows which one it has.
            var isStandIn = value is RunServices || value is RunService || value?.GetType().Assembly.IsDynamic == true;
            lock (log)
            {
                if (!last.TryGetValue(frame, out var known)) return;
                reading.Start();
                var text = isStandIn ? TypeName.Of(type) : Quietly(() => ValueText.Of(value, ValueText.Short));
                reading.Stop();
                if (!known.Values.TryGetValue(name, out var before) || before != text)
                {
                    known.Values[name] = text;
                    log.Add(new object[] { "v", frame, name, TypeName.Of(isStandIn || value == null ? type : value.GetType()), text });
                }
                if (reading.Elapsed > LongestReading) log.Add(new object[] { "novalues" });
            }
        }

        internal void Trace(string text)
        {
            Add(new object[] { "t", Inside, ValueText.Cut(text ?? "", ValueText.Long) });
        }

        /// <summary>Services still work after the run, for a task that goes on.</summary>
        void Add(object[] entry)
        {
            lock (log)
                if (!ended) log.Add(entry);
        }

        internal T Call<T>(string message, string table, object request, Func<T> work)
        {
            // The plug-in may change the record later, so it is read before.
            var sent = Quietly(() => ValueText.Of(request, ValueText.Long));
            var inside = Inside;
            var start = clock.ElapsedMilliseconds;
            string answer = null, error = null;
            try
            {
                var result = work();
                answer = result == null ? null : Quietly(() => ValueText.Of(result, ValueText.Long));
                return result;
            }
            catch (Exception refused)
            {
                error = Quietly(() => refused.Message);
                throw;
            }
            finally
            {
                Add(new object[] { "c", inside, message, table, sent, answer, error, start, clock.ElapsedMilliseconds - start });
            }
        }

        /// <summary>For a recording that is too large: the calls in short and the end of the run, where a crash is.</summary>
        internal static List<object[]> Shorten(List<object[]> events, Failure error, int length)
        {
            const int tail = 1500;
            var from = events.Count - tail;
            var cause = error != null && error.At >= 0 ? events[error.At] : null;
            var gaps = events.Where(entry => (string)entry[0] == "skip").ToList();
            var kept = events.Except(gaps).Where((entry, index) => index >= from || !EventLog.IsStep(entry) || (string)entry[0] == "e").ToList();
            var skipped = gaps.Sum(gap => (int)gap[1]) + events.Count - gaps.Count - kept.Count;
            foreach (var entry in kept)
                for (var i = 1; i < entry.Length; i++)
                    if (entry[i] is string text) entry[i] = ValueText.Cut(text, length);
            if (skipped > 0) kept.Insert(Math.Max(0, kept.Count - tail), new object[] { "skip", skipped });
            if (cause != null) error.At = kept.IndexOf(cause);
            return kept;
        }

        void Thrown(object sender, FirstChanceExceptionEventArgs args)
        {
            if (Current != this) return;
            if (args.Exception is RunEndedException) stopped = args.Exception;
            lock (log)
            {
                // Thrown again on its way up, it is still the same one.
                if (thrown.TryGetValue(args.Exception, out _)) return;
                var entry = new object[] { "x", Inside, args.Exception.GetType().FullName, Quietly(() => ValueText.Cut(ValueText.MessageOf(args.Exception) ?? "", ValueText.Long)) };
                thrown.Add(args.Exception, entry);
                log.Add(entry);
            }
        }

        /// <summary>The first exception behind an error. Plug-ins often catch it and throw another one.</summary>
        int PlaceOf(Exception error, List<object[]> events)
        {
            var chain = new List<Exception>();
            for (var next = error; next != null; next = next.InnerException) chain.Add(next);
            chain.Reverse();
            foreach (var next in chain)
                if (thrown.TryGetValue(next, out var entry)) return events.IndexOf(entry);
            return -1;
        }

        internal static string Quietly(Func<string> work)
        {
            var before = busy;
            busy = true;
            try { return work(); }
            catch (Exception problem) { return "(" + problem.GetType().Name + ")"; }
            finally { busy = before; }
        }

        /// <summary>One open call of a method.</summary>
        sealed class Frame
        {
            public readonly Method Method;
            public readonly Dictionary<string, string> Values = new Dictionary<string, string>();
            public int Line;
            public Frame(Method method) { Method = method; }
        }

        sealed class Stop : IDisposable
        {
            readonly Recorder recorder;
            public Stop(Recorder recorder) { this.recorder = recorder; }
            public void Dispose()
            {
                recorder.ended = true;
                recorder.clock.Stop();
                AppDomain.CurrentDomain.FirstChanceException -= recorder.Thrown;
                Active.Value = null;
            }
        }
    }
}
