#nullable enable
using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;

namespace PluginToolkit;

/// <summary>JSON-RPC over two streams, the way the ToolBox talks to a program: every message stands behind its length.</summary>
/// <param name="handle">Answers a request. The answer to a notification is not sent.</param>
sealed class Rpc(Stream input, Stream output, Func<string, JsonElement, Task<object?>> handle)
{
    readonly ConcurrentDictionary<int, TaskCompletionSource<JsonElement>> open = new();
    int asked;

    /// <summary>Reads until the other side closes its stream.</summary>
    public async Task Listen()
    {
        while (await Read() is { } message)
        {
            var hasId = message.TryGetProperty("id", out var id);
            if (message.TryGetProperty("method", out var method))
            {
                var work = Answer(hasId ? id : null, method.GetString()!, message.TryGetProperty("params", out var parameters) ? parameters : default);
                // Notifications take effect in their order. A request may take as long as a run.
                if (!hasId) await work;
            }
            else if (hasId && open.TryRemove(id.GetInt32(), out var waiting))
            {
                if (message.TryGetProperty("error", out var error)) waiting.SetException(new InvalidOperationException(error.GetProperty("message").GetString()));
                else waiting.SetResult(message.GetProperty("result"));
            }
        }
        foreach (var waiting in open.Values) waiting.TrySetException(new EndOfStreamException("The other side has gone."));
    }

    public Task<JsonElement> Ask(string method, object parameters)
    {
        var id = Interlocked.Increment(ref asked);
        // Who waits goes on somewhere else, so that reading never stops.
        var waiting = open[id] = new(TaskCreationOptions.RunContinuationsAsynchronously);
        Write(new { jsonrpc = "2.0", id, method, @params = parameters });
        return waiting.Task;
    }

    public void Tell(string method, object parameters) => Write(new { jsonrpc = "2.0", method, @params = parameters });

    async Task Answer(JsonElement? id, string method, JsonElement parameters)
    {
        object reply;
        try { reply = new { jsonrpc = "2.0", id, result = await handle(method, parameters) }; }
        catch (Exception problem) { reply = new { jsonrpc = "2.0", id, error = new { code = -32000, message = problem.Message } }; }
        if (id != null) Write(reply);
    }

    void Write(object message)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(message);
        lock (output)
        {
            output.Write(Encoding.ASCII.GetBytes($"Content-Length: {body.Length}\r\n\r\n"));
            output.Write(body);
            output.Flush();
        }
    }

    async Task<JsonElement?> Read()
    {
        var length = 0;
        while (await ReadLine() is { } line)
        {
            if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase)) length = int.Parse(line.AsSpan(15));
            if (line.Length > 0) continue;
            var body = new byte[length];
            await input.ReadExactlyAsync(body);
            return JsonDocument.Parse(body).RootElement;
        }
        return null;
    }

    async Task<string?> ReadLine()
    {
        var line = new StringBuilder();
        var next = new byte[1];
        while (await input.ReadAsync(next) == 1)
        {
            if (next[0] == '\n') return line.ToString().TrimEnd('\r');
            line.Append((char)next[0]);
        }
        return null;
    }
}
