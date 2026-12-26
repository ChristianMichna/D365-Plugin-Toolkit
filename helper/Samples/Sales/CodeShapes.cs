using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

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
                case "endlesscalls": answer = EndlessCalls(); break;
                case "dependency": answer = Pricing.Discount.For(2000m); break;
                case "chatty": answer = Chatty(trace); break;
                case "noise": answer = Noise(trace); break;
                case "local": answer = Local(3); break;
                case "earlybound": answer = EarlyBound(service, (EntityReference)context.InputParameters["Target"]); break;
                case "ownerror": answer = OwnError(5); break;
                case "collection": answer = Collection(); break;
                case "lazy": answer = Lazy(); break;
                case "friend": answer = Pricing.Friends.Price(100m); break;
                case "in": answer = ((IPriced)new Priced()).Total(9m); break;
                case "words": answer = Words().GetAwaiter().GetResult(); break;
                case "filter": answer = Filtered(); break;
                case "late": answer = Late(); break;
                case "attribute": answer = Newtonsoft.Json.JsonConvert.SerializeObject(new Approval { Level = Level.High }); break;
                case "defaults": answer = Defaults(); break;
                case "sets": answer = Sets(service); break;
                case "latecrash": answer = LateRule.Limit(); break;
                case "yield": answer = string.Join("|", Lengths(new List<string> { "a", "bb" })); break;
                case "wrapped": answer = Wrapped(); break;
                case "long": answer = Long(); break;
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

        static int Local(int factor)
        {
            var offset = 10;
            int Add(int number)
            {
                return number * factor + offset;
            }
            var sum = Add(1) + Add(2);
            return sum;
        }

        static string EarlyBound(IOrganizationService service, EntityReference target)
        {
            var account = (Account)service.Retrieve(target.LogicalName, target.Id, new ColumnSet("name"));
            account.Name = account.Name + "!";
            var changed = new Account { Id = account.Id, Name = account.Name };
            return changed.Name;
        }

        static int OwnError(int limit)
        {
            try
            {
                throw new LimitExceeded(limit);
            }
            catch (LimitExceeded problem)
            {
                var length = problem.Message.Length;
                return length;
            }
        }

        static int Collection()
        {
            var basket = new Basket();
            var count = basket.Count;
            return count + basket.Asked;
        }

        static int Lazy()
        {
            var asked = 0;
            var record = new Entity("account") { ["name"] = "Contoso", ["revenue"] = 5 };
            var texts = record.Attributes.Where(pair =>
            {
                asked++;
                return pair.Value is string;
            });
            var found = texts.Count();
            return asked + found;
        }

        static async Task<int> Twice(int input)
        {
            var before = input;
            await Task.Delay(5).ConfigureAwait(false);
            var doubled = before * 2;
            return doubled;
        }

        static async Task<int> Words()
        {
            var length = 0;
            foreach (var word in new[] { "a", "bb" })
            {
                length += word.Length;
                await Task.Delay(5).ConfigureAwait(false);
                length += 1;
            }
            return length;
        }

        /// <summary>The filter runs before the finally block of the method that throws.</summary>
        static int Filtered()
        {
            try
            {
                return Cleaned();
            }
            catch (Exception problem) when (problem is FormatException)
            {
                return problem.Message.Length;
            }
        }

        static int Cleaned()
        {
            var left = 1;
            try
            {
                left = 2;
                throw new FormatException("left");
            }
            finally
            {
                left = 77;
                left = left + 1;
            }
        }

        /// <summary>The value of a static field may come later than the first look at the object.</summary>
        static string Late()
        {
            LateRule.Order = "";
            var order = new LateOrder();
            order.Use();
            return LateRule.Order;
        }

        static IEnumerable<int> Lengths(List<string> words)
        {
            foreach (var word in words)
            {
                var length = word.Length;
                yield return length;
                GC.KeepAlive(words);
            }
        }

        static int Wrapped()
        {
            var basket = new Basket();
            var view = new System.Collections.ObjectModel.ReadOnlyCollection<int>(basket);
            var names = new List<string> { "a" }.AsReadOnly();
            return basket.Asked + names.Count;
        }

        static string Defaults(ConditionOperator condition = ConditionOperator.Like, DayOfWeek day = DayOfWeek.Friday, Pricing.Rounding rounding = Pricing.Rounding.Up)
        {
            const Pricing.Rounding none = Pricing.Rounding.None;
            return condition + "|" + day + "|" + rounding + "|" + none + "|" + ((HandledByAttribute)Attribute.GetCustomAttribute(typeof(Approval), typeof(HandledByAttribute))).Day;
        }

        /// <summary>Between the first and the last steps of a long run, a trace still says which method it is from.</summary>
        static int Chatty(ITracingService trace)
        {
            var rounds = 0;
            while (rounds < 2500) rounds = Say(trace, rounds);
            return rounds;
        }

        static int Say(ITracingService trace, int round)
        {
            trace.Trace("round {0}", round);
            return round + 1;
        }

        static int Sets(IOrganizationService service)
        {
            var names = new HashSet<string> { "a" };
            var pair = (Level: 2, Name: "b");
            var query = new QueryByAttribute("con_setting") { ColumnSet = new ColumnSet("con_value") };
            query.AddAttributeValue("con_name", "ApprovalLimit");
            var found = service.RetrieveMultiple(query).Entities.Count;
            return names.Count + pair.Level + found;
        }

        static int Long()
        {
            var text = new string('x', 50000);
            return text.Length;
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

        /// <summary>Every round calls a method, throws and catches.</summary>
        static int EndlessCalls()
        {
            var rounds = 0;
            while (rounds >= 0)
            {
                try
                {
                    rounds = Next(rounds);
                }
                catch (FormatException)
                {
                    rounds = 1;
                }
            }
            return rounds;
        }

        /// <summary>A task swallows the exception that stops the run, and no line of the build notices.</summary>
        public static void Swallowed() => Task.Run(() => Endless()).ContinueWith(ended => ended.Exception).Wait();

        static int Next(int rounds)
        {
            var next = rounds + 1;
            if (next % 100 == 0) throw new FormatException();
            return next;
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
