using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Threading;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>
    /// Writes down one run. An event is a list that starts with its kind:
    /// "e" a method begins: frame, method. "l" a line is next: frame, line, ms. "v" a variable has a new value: frame, name, type, text.
    /// "c" a call of the environment: message, table, request, answer, error, start in ms, duration in ms. "t" a trace: text.
    /// "x" an exception is thrown: type, message. "skip" events are left out here: how many. "novalues" from here on variables are not read any more.
    /// </summary>
    public sealed class Recorder
    {
        static readonly AsyncLocal<Recorder> Active = new AsyncLocal<Recorder>();
        /// <summary>Set while the recorder itself works on this thread, whose own exceptions are nobody's business.</summary>
        [ThreadStatic] static bool busy;

        /// <summary>The run on this thread or in this chain of tasks. Null when woven code runs on after its run has ended.</summary>
        internal static Recorder Current => Active.Value;

        /// <summary>Dataverse stops a call after two minutes and would throw the recording away. An endless loop ends here instead.</summary>
        static readonly TimeSpan Longest = TimeSpan.FromSeconds(100);
        static readonly TimeSpan LongestReading = TimeSpan.FromSeconds(20);

        readonly EventLog log = new EventLog();
        readonly Stopwatch clock = new Stopwatch();
        readonly Stopwatch reading = new Stopwatch();
        readonly Dictionary<string, string> last = new Dictionary<string, string>();
        readonly Dictionary<Exception, object[]> thrown = new Dictionary<Exception, object[]>(new ByReference());
        readonly List<Method> methods;
        readonly ValueText values;
        readonly TimeSpan longest;
        int frames;

        internal Recorder(Assembly build, List<Method> methods, TimeSpan? longest = null)
        {
            this.methods = methods;
            this.longest = longest ?? Longest;
            values = new ValueText(build);
        }

        internal IDisposable Start()
        {
            Active.Value = this;
            AppDomain.CurrentDomain.FirstChanceException += Thrown;
            clock.Start();
            return new Stop(this);
        }

        internal Recording Finish(ParameterCollection outputs, Exception error)
        {
            lock (log)
            {
                var events = log.Take();
                return new Recording
                {
                    DurationMs = clock.ElapsedMilliseconds,
                    Outputs = outputs.Select(output => new Output { Name = output.Key, Type = TypeName.Of(output.Value?.GetType()), Text = values.Of(output.Value, ValueText.Long) }).ToList(),
                    Error = error == null ? null : new Failure { Type = error.GetType().FullName, Message = error.Message, At = PlaceOf(error, events) },
                    Methods = methods,
                    Events = events,
                };
            }
        }

        internal int Enter(int method)
        {
            lock (log)
            {
                log.Add(new object[] { "e", ++frames, method });
                return frames;
            }
        }

        internal void Line(int frame, int line)
        {
            if (clock.Elapsed > longest) throw new TimeoutException("The run was stopped after " + longest.TotalSeconds + " seconds.");
            lock (log) log.Add(new object[] { "l", frame, line, clock.ElapsedMilliseconds });
        }

        internal void Value(int frame, string name, object value, Type type)
        {
            if (reading.Elapsed > LongestReading) return;
            // A service of the recorder stands in for several of the SDK. The code knows which one it has.
            var isStandIn = value is RunServices || value is RunService;
            lock (log)
            {
                reading.Start();
                var text = isStandIn ? TypeName.Of(type) : Quietly(() => values.Of(value, ValueText.Short));
                reading.Stop();
                var key = frame + " " + name;
                if (!last.TryGetValue(key, out var before) || before != text)
                {
                    last[key] = text;
                    log.Add(new object[] { "v", frame, name, TypeName.Of(isStandIn || value == null ? type : value.GetType()), text });
                }
                if (reading.Elapsed > LongestReading) log.Add(new object[] { "novalues" });
            }
        }

        internal void Trace(string text)
        {
            lock (log) log.Add(new object[] { "t", ValueText.Cut(text ?? "", ValueText.Long) });
        }

        internal T Call<T>(string message, string table, object request, Func<T> work)
        {
            // The plug-in may change the record later, so it is read before.
            var sent = Quietly(() => values.Of(request, ValueText.Long));
            var start = clock.ElapsedMilliseconds;
            string answer = null, error = null;
            try
            {
                var result = work();
                answer = result == null ? null : Quietly(() => values.Of(result, ValueText.Long));
                return result;
            }
            catch (Exception refused)
            {
                error = refused.Message;
                throw;
            }
            finally
            {
                lock (log) log.Add(new object[] { "c", message, table, sent, answer, error, start, clock.ElapsedMilliseconds - start });
            }
        }

        /// <summary>For a recording that is too large: the calls in short and the end of the run, where a crash is.</summary>
        internal static List<object[]> Shorten(List<object[]> events, Failure error)
        {
            const int tail = 1500, length = 500;
            var from = events.Count - tail;
            var cause = error != null && error.At >= 0 ? events[error.At] : null;
            var kept = events.Where((entry, index) => index >= from || !EventLog.IsStep(entry) || (string)entry[0] == "e").ToList();
            var skipped = events.Count - kept.Count;
            foreach (var entry in kept)
                for (var i = 1; i < entry.Length; i++)
                    if (entry[i] is string text) entry[i] = ValueText.Cut(text, length);
            kept.Insert(Math.Max(0, kept.Count - tail), new object[] { "skip", skipped });
            if (cause != null) error.At = kept.IndexOf(cause);
            return kept;
        }

        void Thrown(object sender, FirstChanceExceptionEventArgs args)
        {
            if (busy || Current != this) return;
            lock (log)
            {
                // Thrown again on its way up, it is still the same one.
                if (thrown.ContainsKey(args.Exception)) return;
                var entry = new object[] { "x", args.Exception.GetType().FullName, Quietly(() => ValueText.Cut(args.Exception.Message, ValueText.Long)) };
                thrown[args.Exception] = entry;
                log.Add(entry);
            }
        }

        /// <summary>The first exception behind an error. Plug-ins often catch it and throw another one.</summary>
        int PlaceOf(Exception error, List<object[]> events)
        {
            var chain = new List<Exception>();
            for (var next = error; next != null; next = next.InnerException) chain.Add(next);
            chain.Reverse();
            var first = chain.FirstOrDefault(thrown.ContainsKey);
            return first == null ? -1 : events.IndexOf(thrown[first]);
        }

        static string Quietly(Func<string> work)
        {
            var before = busy;
            busy = true;
            try { return work(); }
            catch (Exception problem) { return "(" + problem.GetType().Name + ")"; }
            finally { busy = before; }
        }

        sealed class Stop : IDisposable
        {
            readonly Recorder recorder;
            public Stop(Recorder recorder) { this.recorder = recorder; }
            public void Dispose()
            {
                recorder.clock.Stop();
                AppDomain.CurrentDomain.FirstChanceException -= recorder.Thrown;
                Active.Value = null;
            }
        }

        sealed class ByReference : IEqualityComparer<Exception>
        {
            public bool Equals(Exception one, Exception other) => ReferenceEquals(one, other);
            public int GetHashCode(Exception one) => System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(one);
        }
    }
}
