using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>Keeps the log lines of an app, written as the running server writes them.</summary>
internal sealed class LogCapture : Stream
{
    private readonly ConcurrentQueue<string> _lines = new();

    /// <summary>The whole log as text.</summary>
    public string Text => string.Concat(_lines);

    /// <inheritdoc />
    public override bool CanRead => false;

    /// <inheritdoc />
    public override bool CanSeek => false;

    /// <inheritdoc />
    public override bool CanWrite => true;

    /// <inheritdoc />
    public override long Length => throw new NotSupportedException();

    /// <inheritdoc />
    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    /// <summary>Finds the lines of one event.</summary>
    /// <param name="message">The text of the event.</param>
    /// <returns>Its lines.</returns>
    public IReadOnlyList<JsonElement> Events(string message) =>
        [
            .. _lines
                .Select(line => JsonElement.Parse(line))
                .Where(line => line.GetProperty("msg").GetString() == message),
        ];

    /// <summary>Makes the log that writes here.</summary>
    /// <returns>The log.</returns>
    public JsonLogProvider Provider() => new(this, TimeProvider.System);

    /// <inheritdoc />
    public override void Write(byte[] buffer, int offset, int count) => Write(buffer.AsSpan(offset, count));

    /// <inheritdoc />
    public override void Write(ReadOnlySpan<byte> buffer) => _lines.Enqueue(Encoding.UTF8.GetString(buffer));

    /// <inheritdoc />
    public override void Flush() { }

    /// <inheritdoc />
    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    /// <inheritdoc />
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

    /// <inheritdoc />
    public override void SetLength(long value) => throw new NotSupportedException();
}
