using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;

namespace PluginToolkit
{
    /// <summary>What the tool sends. Everything travels in one text, so the Custom API stays the same when the helper learns something new.</summary>
    [DataContract]
    public sealed class Request
    {
        /// <summary>
        /// The version of the helper the tool counts on. After an update, some servers of Dataverse still answer with the version
        /// before for a while. That one refuses, so that the tool can ask again.
        /// </summary>
        [DataMember(Name = "helper")] public string Helper { get; set; }
        /// <summary>"describe" lists the plug-in classes of the build, "names" the tables and columns in its code, "run" runs one of the classes.
        /// "listen" writes down the real calls of a step from now on. For a run on the computer of the user, "context" tells what a call of the environment knows about it, and "calls" makes the calls of the code.</summary>
        [DataMember(Name = "do")] public string Do { get; set; }
        [DataMember(Name = "assembly")] public string Assembly { get; set; }
        [DataMember(Name = "symbols")] public string Symbols { get; set; }
        /// <summary>Other files of the build that the plug-in needs.</summary>
        [DataMember(Name = "dependencies")] public List<string> Dependencies { get; set; }
        [DataMember(Name = "className")] public string ClassName { get; set; }
        [DataMember(Name = "message")] public string Message { get; set; }
        [DataMember(Name = "inputs")] public List<Input> Inputs { get; set; }
        /// <summary>The step the class runs for. Null for a Custom API.</summary>
        [DataMember(Name = "step")] public Step Step { get; set; }
        /// <summary>What Dataverse has recorded of a real call of the step, to repeat it. The message and the inputs are in there then.</summary>
        [DataMember(Name = "call")] public string Call { get; set; }
        [DataMember(Name = "calls")] public List<Call> Calls { get; set; }
        /// <summary>The id for the step that listens, see <see cref="Listen"/>.</summary>
        [DataMember(Name = "listener")] public string Listener { get; set; }
        /// <summary>True keeps the data of the run. Otherwise everything is rolled back.</summary>
        [DataMember(Name = "keep")] public bool Keep { get; set; }
    }

    /// <summary>When Dataverse would call the class, and with what.</summary>
    [DataContract]
    public sealed class Step
    {
        /// <summary>Of the registered one. Null for one that is only tried.</summary>
        [DataMember(Name = "id")] public string Id { get; set; }
        [DataMember(Name = "name")] public string Name { get; set; }
        [DataMember(Name = "message")] public string Message { get; set; }
        [DataMember(Name = "table")] public string Table { get; set; }
        /// <summary>10 and 20 are before saving, 40 is after it.</summary>
        [DataMember(Name = "stage")] public int Stage { get; set; }
        /// <summary>0 runs with the change, 1 later on its own.</summary>
        [DataMember(Name = "mode")] public int Mode { get; set; }
        /// <summary>The one everybody may read. The secure one is read when the run begins, so that it is not in the request. In the recording it is hidden as a whole.</summary>
        [DataMember(Name = "configuration")] public string Configuration { get; set; }
        /// <summary>The user the step runs as. Null for the one who has made the change.</summary>
        [DataMember(Name = "userId")] public string UserId { get; set; }
        [DataMember(Name = "images")] public List<Image> Images { get; set; }
    }

    /// <summary>A copy of the record from before or after the change.</summary>
    [DataContract]
    public sealed class Image
    {
        [DataMember(Name = "alias")] public string Alias { get; set; }
        /// <summary>0 from before, 1 from after, 2 both.</summary>
        [DataMember(Name = "type")] public int Type { get; set; }
        /// <summary>Null for all.</summary>
        [DataMember(Name = "columns")] public List<string> Columns { get; set; }
    }

    /// <summary>One value for the plug-in. Type is a name of the parameter types of Custom APIs.</summary>
    [DataContract]
    public sealed class Input
    {
        [DataMember(Name = "name")] public string Name { get; set; }
        [DataMember(Name = "type")] public string Type { get; set; }
        /// <summary>Written the same in every language: 1.5, true, 2026-12-31T10:00:00Z. For a record its id.</summary>
        [DataMember(Name = "value")] public string Value { get; set; }
        [DataMember(Name = "table")] public string Table { get; set; }
        /// <summary>The columns of a record, the records of a collection or the texts of a list.</summary>
        [DataMember(Name = "items")] public List<Input> Items { get; set; }
    }

    /// <summary>A call of the environment by code that runs on the computer of the user.</summary>
    [DataContract]
    public sealed class Call
    {
        /// <summary>Null for the system.</summary>
        [DataMember(Name = "userId")] public string UserId { get; set; }
        /// <summary>See <see cref="SdkText"/>.</summary>
        [DataMember(Name = "request")] public string Request { get; set; }
        /// <summary>Dataverse has refused it, and the code went on.</summary>
        [DataMember(Name = "refused")] public bool Refused { get; set; }
    }

    /// <summary>What the last call has brought, or the first one that was refused and had worked before.</summary>
    [DataContract]
    public sealed class Answer
    {
        /// <summary>See <see cref="SdkText"/>.</summary>
        [DataMember(Name = "response")] public string Response { get; set; }
        [DataMember(Name = "error")] public string Error { get; set; }
        /// <summary>The details of Dataverse for the error. Null when it has none.</summary>
        [DataMember(Name = "fault")] public string Fault { get; set; }
        /// <summary>Why the helper itself does not do it. That ends the run.</summary>
        [DataMember(Name = "end")] public string End { get; set; }
        /// <summary>The place of the refused call in the list.</summary>
        [DataMember(Name = "at")] public int At { get; set; }
    }

    [DataContract]
    public sealed class Description
    {
        [DataMember(Name = "assembly")] public string Assembly { get; set; }
        [DataMember(Name = "version")] public string Version { get; set; }
        [DataMember(Name = "classes")] public List<string> Classes { get; set; }
        /// <summary>Names of assemblies the build needs and the sandbox does not have.</summary>
        [DataMember(Name = "missing")] public List<string> Missing { get; set; }
    }

    [DataContract]
    public sealed class Names
    {
        [DataMember(Name = "names")] public List<Name> All { get; set; }
    }

    /// <summary>The name of a table or a column in the code.</summary>
    [DataContract]
    public sealed class Name
    {
        /// <summary>"table" or "column".</summary>
        [DataMember(Name = "kind")] public string Kind { get; set; }
        [DataMember(Name = "name")] public string Text { get; set; }
        /// <summary>The table a column is of. Null when the code does not tell.</summary>
        [DataMember(Name = "table")] public string Table { get; set; }
        [DataMember(Name = "method")] public string Method { get; set; }
        /// <summary>Null without a PDB, and the line is 0.</summary>
        [DataMember(Name = "file")] public string File { get; set; }
        [DataMember(Name = "line")] public int Line { get; set; }
    }

    [DataContract]
    public sealed class Recording
    {
        [DataMember(Name = "durationMs")] public long DurationMs { get; set; }
        [DataMember(Name = "outputs")] public List<Output> Outputs { get; set; }
        /// <summary>The columns of the target a step has changed before saving. One without a text is removed.</summary>
        [DataMember(Name = "target")] public List<Output> Target { get; set; }
        /// <summary>The id a step on Create has got for its record in this run. Null when the user has chosen one.</summary>
        [DataMember(Name = "newId", EmitDefaultValue = false)] public string NewId { get; set; }
        [DataMember(Name = "error")] public Failure Error { get; set; }
        [DataMember(Name = "methods")] public List<Method> Methods { get; set; }
        /// <summary>Each starts with its kind, see <see cref="Recorder"/>.</summary>
        [DataMember(Name = "events")] public List<object[]> Events { get; set; }
    }

    [DataContract]
    public sealed class Output
    {
        [DataMember(Name = "name")] public string Name { get; set; }
        [DataMember(Name = "type")] public string Type { get; set; }
        [DataMember(Name = "text")] public string Text { get; set; }
    }

    [DataContract]
    public sealed class Failure
    {
        [DataMember(Name = "type")] public string Type { get; set; }
        [DataMember(Name = "message")] public string Message { get; set; }
        /// <summary>Place of the exception in the events that started it, or -1.</summary>
        [DataMember(Name = "at")] public int At { get; set; }
    }

    [DataContract]
    public sealed class Method
    {
        [DataMember(Name = "name")] public string Name { get; set; }
        [DataMember(Name = "file")] public string File { get; set; }
        /// <summary>Where a run can stop.</summary>
        [DataMember(Name = "lines")] public List<int> Lines { get; set; }
    }

    static class Wire
    {
        /// <summary>
        /// Stands before an answer that travels as an error text. The rest has only letters, digits, - and _, so logs and
        /// telemetry on the way take it for one long token and never show data of the environment.
        /// </summary>
        public const string Mark = "PTK1:";
        /// <summary>Before the version of a helper the tool did not ask for.</summary>
        public const string OtherVersion = "PTK1-VERSION:";

        public static T Read<T>(string packed)
        {
            var plain = packed.Replace('-', '+').Replace('_', '/').TrimEnd('=');
            using (var zipped = new GZipStream(new MemoryStream(System.Convert.FromBase64String(plain.PadRight((plain.Length + 3) / 4 * 4, '='))), CompressionMode.Decompress))
                return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(zipped);
        }

        public static string Write<T>(T answer)
        {
            var bytes = new MemoryStream();
            using (var zip = new GZipStream(bytes, CompressionLevel.Optimal, true))
                new DataContractJsonSerializer(typeof(T)).WriteObject(zip, answer);
            return System.Convert.ToBase64String(bytes.ToArray()).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }
    }
}
