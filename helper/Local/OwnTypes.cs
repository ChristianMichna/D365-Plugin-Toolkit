#nullable enable
using System.Reflection;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Microsoft.Xrm.Sdk.Messages;

namespace PluginToolkit;

/// <summary>Dataverse gives a build with early-bound classes its own ones.</summary>
sealed class OwnTypes(Assembly build)
{
    readonly Dictionary<string, Type> records = Named<EntityLogicalNameAttribute>(build, known => known.LogicalName);
    readonly Dictionary<string, Type> responses = Named<ResponseProxyAttribute>(build, known => known.Name);

    public Assembly Build => build;

    static Dictionary<string, Type> Named<T>(Assembly build, Func<T, string> nameOf) where T : Attribute =>
        Assemblies.TypesOf(build).Where(type => type.IsDefined(typeof(T), false)).GroupBy(type => nameOf(type.GetCustomAttribute<T>()!)).ToDictionary(types => types.Key, types => types.First());

    public OrganizationResponse Of(OrganizationResponse response)
    {
        foreach (var name in response.Results.Keys.ToList()) response.Results[name] = Typed(response.Results[name]);
        if (response.ResponseName == null || !responses.TryGetValue(response.ResponseName, out var type)) return response;
        var typed = (OrganizationResponse)Activator.CreateInstance(type)!;
        typed.ResponseName = response.ResponseName;
        typed.Results = response.Results;
        return typed;
    }

    object? Typed(object? value)
    {
        if (value is EntityCollection many)
            for (var at = 0; at < many.Entities.Count; at++) many.Entities[at] = (Entity)Typed(many.Entities[at])!;
        if (value is ExecuteMultipleResponseItemCollection items)
            foreach (var item in items.Where(item => item.Response != null)) item.Response = Of(item.Response);
        if (value is not Entity record) return value;
        foreach (var column in record.Attributes.Where(column => column.Value is EntityCollection)) Typed(column.Value);
        foreach (var related in record.RelatedEntities.Values) Typed(related);
        return record.LogicalName != null && records.TryGetValue(record.LogicalName, out var type) ? typeof(Entity).GetMethod(nameof(Entity.ToEntity))!.MakeGenericMethod(type).Invoke(record, null) : record;
    }
}
