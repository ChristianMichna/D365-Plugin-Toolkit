using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.Serialization;
using System.Xml;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>
    /// Objects of the SDK as text: requests, responses, faults. A class of the build travels as the class of the SDK it extends, because the
    /// environment does not know it.
    /// </summary>
    sealed class SdkText : DataContractResolver
    {
        const string Space = "sdk", List = "[]";
        static readonly Assembly[] Sdk = { typeof(Entity).Assembly, typeof(WhoAmIRequest).Assembly };
        static readonly Type[] Extended = { typeof(Entity), typeof(OrganizationRequest), typeof(OrganizationResponse) };
        /// <summary>The serializer knows these itself, but not a list of them.</summary>
        static readonly Dictionary<string, Type> Simple = new[] { typeof(string), typeof(int), typeof(long), typeof(double), typeof(decimal), typeof(bool), typeof(Guid), typeof(DateTime), typeof(object) }.ToDictionary(type => type.FullName);

        static DataContractSerializer Serializer => new DataContractSerializer(typeof(object), new DataContractSerializerSettings { DataContractResolver = new SdkText() });

        public static string Write(object value)
        {
            var bytes = new MemoryStream();
            // The binary form keeps every character of a text as it is.
            using (var zip = new GZipStream(bytes, CompressionLevel.Fastest))
            using (var xml = XmlDictionaryWriter.CreateBinaryWriter(zip)) Serializer.WriteObject(xml, value);
            return Convert.ToBase64String(bytes.ToArray());
        }

        public static object Read(string text)
        {
            using (var zipped = new GZipStream(new MemoryStream(Convert.FromBase64String(text)), CompressionMode.Decompress))
            using (var xml = XmlDictionaryReader.CreateBinaryReader(zipped, XmlDictionaryReaderQuotas.Max)) return Serializer.ReadObject(xml);
        }

        public override bool TryResolveType(Type type, Type declaredType, DataContractResolver knownTypeResolver, out XmlDictionaryString typeName, out XmlDictionaryString typeNamespace)
        {
            var name = Simple.ContainsKey(type.FullName) ? null : NameOf(type);
            if (name == null) return knownTypeResolver.TryResolveType(type, declaredType, null, out typeName, out typeNamespace);
            var words = new XmlDictionary();
            typeName = words.Add(XmlConvert.EncodeLocalName(name));
            typeNamespace = words.Add(Space);
            return true;
        }

        public override Type ResolveName(string typeName, string typeNamespace, Type declaredType, DataContractResolver knownTypeResolver) =>
            typeNamespace == Space ? TypeOf(XmlConvert.DecodeName(typeName)) : knownTypeResolver.ResolveName(typeName, typeNamespace, declaredType, null);

        static string NameOf(Type type)
        {
            if (type.IsArray) return NameOf(type.GetElementType()) is string item ? item + List : null;
            var plain = Sdk.Contains(type.Assembly) ? type : Extended.FirstOrDefault(known => known.IsAssignableFrom(type));
            return plain != null || Simple.ContainsKey(type.FullName) ? (plain ?? type).FullName : null;
        }

        static Type TypeOf(string name) => name.EndsWith(List, StringComparison.Ordinal)
            ? TypeOf(name.Substring(0, name.Length - List.Length))?.MakeArrayType()
            : Simple.TryGetValue(name, out var simple) ? simple : Sdk.Select(assembly => assembly.GetType(name)).FirstOrDefault(type => type != null)
                // The SDK of the user can be older than the environment.
                ?? (name.EndsWith("Response", StringComparison.Ordinal) ? typeof(OrganizationResponse) : null);
    }
}
