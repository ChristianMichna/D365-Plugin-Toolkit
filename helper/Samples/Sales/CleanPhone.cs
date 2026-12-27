using System;
using System.Linq;
using Microsoft.Xrm.Sdk;

namespace Contoso.Sales
{
    /// <summary>For a step on Update of account before saving, but not registered yet. Brings the phone number into one format and refuses numbers that cost extra.</summary>
    public class CleanPhone : IPlugin
    {
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            var target = (Entity)context.InputParameters["Target"];
            var entered = target.GetAttributeValue<string>("telephone1");
            if (string.IsNullOrWhiteSpace(entered)) return;

            var cleaned = Clean(entered);
            if (cleaned.StartsWith("+49900"))
            {
                throw new InvalidPluginExecutionException($"{entered} costs extra, please enter another number.");
            }
            target["telephone1"] = cleaned;
        }

        static string Clean(string entered)
        {
            var digits = new string(entered.Where(char.IsDigit).ToArray());
            return digits.StartsWith("0") ? "+49" + digits.Substring(1) : "+" + digits;
        }
    }
}
