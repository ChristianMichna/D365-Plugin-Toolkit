using System;
using System.Collections.Generic;

namespace PluginToolkit
{
    /// <summary>Takes the secure configuration of a step out of a recording, because an AI may read that.</summary>
    sealed class SecretText
    {
        const string Mask = "(secure configuration)";
        /// <summary>Shorter ones, like 1 or yes, are no secret and stand everywhere.</summary>
        const int Shortest = 4;

        /// <summary>Where an event holds values, and not names of the code or of tables.</summary>
        static readonly Dictionary<string, int[]> Values = new Dictionary<string, int[]> { ["v"] = new[] { 4 }, ["c"] = new[] { 4, 5, 6 }, ["t"] = new[] { 2 }, ["x"] = new[] { 3 } };

        readonly string secret;

        public SecretText(string secret)
        {
            // Without the spaces around it, because many plug-ins trim it.
            secret = secret?.Trim();
            this.secret = secret?.Length >= Shortest ? secret : null;
        }

        public void Hide(object[] entry)
        {
            if (Values.TryGetValue((string)entry[0], out var places))
                foreach (var place in places) entry[place] = Hide((string)entry[place]);
        }

        public string Hide(string text)
        {
            if (secret == null || text == null) return text;
            text = text.Replace(secret, Mask);
            // Long texts are cut, and what is left of the secret there ends at the mark for it.
            for (var end = text.IndexOf('…'); end >= 0; end = text.IndexOf('…', end + 1))
                for (var start = Math.Max(0, end - secret.Length); start <= end - Shortest; start++)
                {
                    if (string.CompareOrdinal(text, start, secret, 0, end - start) != 0) continue;
                    text = text.Substring(0, start) + Mask + text.Substring(end);
                    end = start + Mask.Length;
                    break;
                }
            return text;
        }
    }
}
