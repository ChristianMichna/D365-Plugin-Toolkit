using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization;
using System.Text;
using System.Xml;
using Microsoft.Xrm.Sdk;

namespace PluginToolkit
{
    /// <summary>
    /// A call Dataverse has recorded for the profiler of plug-ins. It writes the context as numbered fields (Protocol Buffers), and the objects
    /// of the SDK in them as binary XML. Microsoft does not describe the numbers, so everything a run depends on is checked.
    /// </summary>
    sealed class RealCall : IPluginExecutionContext7
    {
        readonly Dictionary<int, byte[]> parts = new Dictionary<int, byte[]>();
        readonly Dictionary<int, long> numbers = new Dictionary<int, long>();

        public static RealCall Read(string recorded)
        {
            try
            {
                var call = new RealCall(Convert.FromBase64String(recorded));
                if (call.Stage != 10 && call.Stage != 20 && call.Stage != StepRun.AfterSaving) throw new FormatException("It has no stage.");
                if (call.UserId == Guid.Empty || call.InitiatingUserId == Guid.Empty) throw new FormatException("It has no user.");
                return call;
            }
            catch (Exception unknown)
            {
                throw new InvalidPluginExecutionException("The helper cannot read what Dataverse has recorded of the call: " + unknown.Message, unknown);
            }
        }

        RealCall(byte[] recorded)
        {
            using (var fields = new BinaryReader(new MemoryStream(recorded)))
            {
                while (fields.BaseStream.Position < recorded.Length)
                {
                    var key = Number(fields);
                    var field = (int)(key >> 3);
                    if ((key & 7) == 0) numbers[field] = Number(fields);
                    else if ((key & 7) == 2) parts[field] = Part(fields, Number(fields));
                    else throw new FormatException("Field " + field + " has an unknown kind.");
                }
            }
            MessageName = Text(21) ?? throw new FormatException("It has no message.");
            InputParameters = Value<ParameterCollection>(17) ?? throw new FormatException("It has no inputs.");
            OutputParameters = Value<ParameterCollection>(16) ?? new ParameterCollection();
            SharedVariables = Value<ParameterCollection>(15) ?? new ParameterCollection();
            PostEntityImages = Value<EntityImageCollection>(7) ?? new EntityImageCollection();
            PreEntityImages = Value<EntityImageCollection>(8) ?? new EntityImageCollection();
            // One for every record of a message like UpdateMultiple.
            PreEntityImagesCollection = Value<EntityImageCollection[]>(34) ?? new[] { PreEntityImages };
            PostEntityImagesCollection = Value<EntityImageCollection[]>(35) ?? new[] { PostEntityImages };
            OwningExtension = Value<EntityReference>(6);
            ParentContext = parts.TryGetValue(27, out var parent) ? new RealCall(parent) : null;
        }

        static long Number(BinaryReader fields)
        {
            long number = 0;
            for (var shift = 0; ; shift += 7)
            {
                var part = fields.ReadByte();
                number |= (long)(part & 127) << shift;
                if (part < 128) return number;
            }
        }

        static byte[] Part(BinaryReader fields, long length)
        {
            var part = fields.ReadBytes(checked((int)length));
            return part.Length == length ? part : throw new EndOfStreamException("It ends too early.");
        }

        T Value<T>(int field) where T : class
        {
            if (!parts.TryGetValue(field, out var part)) return null;
            using (var xml = XmlDictionaryReader.CreateBinaryReader(part, XmlDictionaryReaderQuotas.Max)) return (T)new DataContractSerializer(typeof(T)).ReadObject(xml);
        }

        string Text(int field) => parts.TryGetValue(field, out var part) ? Encoding.UTF8.GetString(part) : null;
        Guid Id(int field) => Guid.TryParse(Text(field), out var id) ? id : Guid.Empty;
        long Number(int field) => numbers.TryGetValue(field, out var number) ? number : 0;

        public string MessageName { get; }
        public ParameterCollection InputParameters { get; }
        public ParameterCollection OutputParameters { get; }
        public ParameterCollection SharedVariables { get; }
        public EntityImageCollection PreEntityImages { get; }
        public EntityImageCollection PostEntityImages { get; }
        public EntityReference OwningExtension { get; }
        public IPluginExecutionContext ParentContext { get; }

        public int Mode => (int)Number(1);
        public bool IsInTransaction => Number(2) == 1;
        public bool IsExecutingOffline => false;
        public bool IsOfflinePlayback => false;
        public Guid CorrelationId => Id(5);
        public Guid PrimaryEntityId => Id(9);
        public Guid OrganizationId => Id(10);
        public string OrganizationName => Text(11);
        public Guid OperationId => Id(12);
        public Guid BusinessUnitId => Id(13);
        public Guid InitiatingUserId => Id(14);
        public string SecondaryEntityName => Text(18);
        public Guid? RequestId => parts.ContainsKey(19) ? Id(19) : (Guid?)null;
        public string PrimaryEntityName => Text(20);
        public int Depth => (int)Number(22);
        public int IsolationMode => (int)Number(23);
        public Guid UserId => Id(24);
        public DateTime OperationCreatedOn => DateTime.TryParse(Text(25), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var time) ? time : default(DateTime);
        public int Stage => (int)Number(26);

        public Guid UserAzureActiveDirectoryObjectId => Id(28);
        public Guid InitiatingUserAzureActiveDirectoryObjectId => Id(29);
        public Guid InitiatingUserApplicationId => Id(30);
        public Guid PortalsContactId => Id(31);
        public bool IsPortalsClientCall => Number(32) == 1;
        public Guid AuthenticatedUserId => Id(33);
        public EntityImageCollection[] PreEntityImagesCollection { get; }
        public EntityImageCollection[] PostEntityImagesCollection { get; }
        public string InitiatingUserAgent => Text(36);
        public string EnvironmentId => Text(37);
        public Guid TenantId => Id(38);
        public bool IsApplicationUser => Number(39) == 1;
    }
}
