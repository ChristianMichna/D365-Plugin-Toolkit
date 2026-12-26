using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.Xrm.Sdk;

namespace Contoso.Sales
{
    /// <summary>One small plug-in for each kind of code a recording has to get right.</summary>
    public class CodeShapes : PluginBase
    {
        readonly string unsecure;

        public CodeShapes(string unsecure, string secure) { this.unsecure = unsecure ?? secure ?? "none"; }

        protected override void Run(IPluginExecutionContext context, IOrganizationService service, ITracingService trace)
        {
            var shape = (string)context.InputParameters["Shape"];
            object answer;
            switch (shape)
            {
                case "lambda": answer = Lambda(3); break;
                case "async": answer = Twice(21).GetAwaiter().GetResult(); break;
                case "iterator": answer = Squares(3).Sum(); break;
                case "generic": answer = First(new[] { 7, 8 }); break;
                case "caught": answer = Caught("no number"); break;
                case "loop": answer = Loop(20000); break;
                case "endless": answer = Endless(); break;
                case "dependency": answer = Pricing.Discount.For(2000m); break;
                case "noise": answer = Noise(trace); break;
                case "ref": answer = ByReference(); break;
                case "inputs": answer = string.Join("|", context.InputParameters.Select(pair => pair.Key + ":" + pair.Value?.GetType().Name)); break;
                default: throw new InvalidPluginExecutionException("Unknown shape " + shape + ", " + unsecure);
            }
            context.OutputParameters["Answer"] = Convert.ToString(answer, System.Globalization.CultureInfo.InvariantCulture);
        }

        static int Lambda(int factor)
        {
            var offset = 10;
            var numbers = new List<int> { 1, 2 };
            return numbers.Select(number =>
            {
                var product = number * factor;
                return product + offset;
            }).Sum();
        }

        static async Task<int> Twice(int input)
        {
            var before = input;
            await Task.Delay(5).ConfigureAwait(false);
            var doubled = before * 2;
            return doubled;
        }

        static IEnumerable<int> Squares(int count)
        {
            for (var i = 1; i <= count; i++)
            {
                var square = i * i;
                yield return square;
            }
        }

        static T First<T>(IEnumerable<T> items)
        {
            var first = items.First();
            return first;
        }

        static int Caught(string text)
        {
            var result = -1;
            try
            {
                result = int.Parse(text);
            }
            catch (FormatException)
            {
                result = 0;
            }
            finally
            {
                result += 1;
            }
            return result;
        }

        static int Loop(int rounds)
        {
            var sum = 0;
            for (var i = 0; i < rounds; i++)
            {
                sum += i % 7;
            }
            var done = sum;
            return done;
        }

        static int Endless()
        {
            var rounds = 0;
            while (rounds >= 0)
            {
                rounds = rounds % 1000 + 1;
            }
            return rounds;
        }

        /// <summary>Traces much that cannot be packed, and crashes at the end.</summary>
        static int Noise(ITracingService trace)
        {
            var bytes = new byte[7000];
            var random = new Random(1);
            for (var i = 0; i < 1000; i++)
            {
                random.NextBytes(bytes);
                trace.Trace(Convert.ToBase64String(bytes));
            }
            string nothing = null;
            return nothing.Length;
        }

        static int ByReference()
        {
            var number = 1;
            Raise(ref number, out var before);
            return number + before;
        }

        static void Raise(ref int number, out int before)
        {
            before = number;
            number += 1;
        }
    }
}
