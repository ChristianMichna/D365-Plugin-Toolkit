using System.Collections.Generic;
using System.Linq;

namespace PluginToolkit
{
    /// <summary>
    /// The events of a run. A long loop would make millions, so only the first and the last steps stay. Calls, traces and
    /// exceptions stay in between too, and so does what the last steps need: their methods and the values of their variables.
    /// </summary>
    sealed class EventLog
    {
        internal const int First = 5000, Last = 2000, Between = 3000;

        readonly List<object[]> head = new List<object[]>();
        readonly List<object[]> between = new List<object[]>();
        readonly Queue<object[]> tail = new Queue<object[]>();
        readonly Dictionary<int, object[]> begun = new Dictionary<int, object[]>();
        readonly Dictionary<int, Dictionary<string, object[]>> values = new Dictionary<int, Dictionary<string, object[]>>();
        int skipped;

        /// <summary>Whether it only shows the way through the code.</summary>
        public static bool IsStep(object[] entry) => entry[0] is string kind && (kind == "e" || kind == "l" || kind == "v");

        public void Add(object[] entry)
        {
            if (head.Count < First)
            {
                head.Add(entry);
                return;
            }
            tail.Enqueue(entry);
            if (tail.Count > Last) Drop(tail.Dequeue());
        }

        public List<object[]> Take()
        {
            var needed = new HashSet<int>(tail.Where(IsStep).Select(entry => (int)entry[1]));
            var before = begun.Where(pair => needed.Contains(pair.Key)).Select(pair => pair.Value)
                .Concat(values.Where(pair => needed.Contains(pair.Key)).SelectMany(pair => pair.Value.Values)).ToList();
            var gap = skipped == 0 ? new List<object[]>() : new List<object[]> { new object[] { "skip", skipped - before.Count } };
            return head.Concat(between).Concat(gap).Concat(before).Concat(tail).ToList();
        }

        void Drop(object[] entry)
        {
            if (!IsStep(entry) && between.Count < Between)
            {
                between.Add(entry);
                return;
            }
            skipped++;
            if ((string)entry[0] == "e") begun[(int)entry[1]] = entry;
            if ((string)entry[0] != "v") return;
            if (!values.TryGetValue((int)entry[1], out var known)) values[(int)entry[1]] = known = new Dictionary<string, object[]>();
            known[(string)entry[2]] = entry;
        }
    }
}
