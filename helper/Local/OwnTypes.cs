#nullable enable
using System.Reflection;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;

namespace PluginToolkit;

/// <summary>Dataverse gives a build with early-bound classes its own ones.</summary>
static class OwnTypes
{
    public static OrganizationResponse Of(OrganizationResponse response, Assembly? build)
    {
        if (build == null) return response;
        var own = Assemblies.TypesOf(build).ToList();
        foreach (var name in response.Results.Keys.ToList()) response.Results[name] = Typed(response.Results[name], own);
        var type = own.Find(type => type.GetCustomAttribute<ResponseProxyAttribute>() is { } known && known.Name == response.ResponseName);
        if (type == null) return response;
        var typed = (OrganizationResponse)Activator.CreateInstance(type)!;
        typed.ResponseName = response.ResponseName;
        typed.Results = response.Results;
        return typed;
    }

    static object? Typed(object? value, List<Type> own)
    {
        if (value is EntityCollection many)
            for (var at = 0; at < many.Entities.Count; at++) many.Entities[at] = (Entity)Typed(many.Entities[at], own)!;
        if (value is not Entity record) return value;
        foreach (var column in record.Attributes.Where(column => column.Value is EntityCollection)) Typed(column.Value, own);
        foreach (var related in record.RelatedEntities.Values) Typed(related, own);
        var type = own.Find(type => type.GetCustomAttribute<EntityLogicalNameAttribute>() is { } known && known.LogicalName == record.LogicalName);
        return type == null ? record : typeof(Entity).GetMethod(nameof(Entity.ToEntity))!.MakeGenericMethod(type).Invoke(record, null);
    }
}
