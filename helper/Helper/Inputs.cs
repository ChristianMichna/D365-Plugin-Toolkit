using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>Makes the values of the SDK from what the user has typed.</summary>
    static class Inputs
    {
        public static ParameterCollection Read(List<Input> inputs)
        {
            var parameters = new ParameterCollection();
            foreach (var input in inputs ?? new List<Input>()) parameters[input.Name] = Value(input);
            return parameters;
        }

        static object Value(Input input)
        {
            try
            {
                switch (input.Type)
                {
                    case "Entity": return Record(input);
                    case "EntityCollection": return new EntityCollection(Items(input).Select(Record).ToList()) { EntityName = input.Table };
                    case "StringArray": return Items(input).Select(item => item.Value).ToArray();
                }
                if (input.Value == null) return null;
                switch (input.Type)
                {
                    case "Boolean": return bool.Parse(input.Value);
                    case "DateTime": return DateTime.Parse(input.Value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal);
                    case "Decimal": return Number(input.Value);
                    case "Float": return double.Parse(input.Value, NumberStyles.Float, CultureInfo.InvariantCulture);
                    case "Integer": return int.Parse(input.Value, CultureInfo.InvariantCulture);
                    case "Money": return new Money(Number(input.Value));
                    case "Picklist": return new OptionSetValue(int.Parse(input.Value, CultureInfo.InvariantCulture));
                    case "String": return input.Value;
                    case "Guid": return Guid.Parse(input.Value);
                    case "EntityReference": return new EntityReference(input.Table, Guid.Parse(input.Value));
                }
            }
            catch (FormatException) { throw Wrong(input); }
            catch (OverflowException) { throw Wrong(input); }
            throw new InvalidPluginExecutionException("The helper does not know the type " + input.Type + " of " + input.Name + ".");
        }

        static decimal Number(string text) => decimal.Parse(text, NumberStyles.Number & ~NumberStyles.AllowThousands, CultureInfo.InvariantCulture);

        static Entity Record(Input input)
        {
            var record = new Entity(input.Table);
            if (!string.IsNullOrEmpty(input.Value)) record.Id = Guid.Parse(input.Value);
            foreach (var column in Items(input)) record[column.Name] = Value(column);
            return record;
        }

        static List<Input> Items(Input input) => input.Items ?? new List<Input>();

        /// <summary>Without the value, because this text can end up in a log.</summary>
        static Exception Wrong(Input input) => new InvalidPluginExecutionException("The value of " + input.Name + " is no " + input.Type + ".");
    }
}
