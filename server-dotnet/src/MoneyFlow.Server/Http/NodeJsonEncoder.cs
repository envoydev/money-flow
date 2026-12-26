using System.Buffers;
using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;

namespace MoneyFlow.Server.Http;

/// <summary>
/// Escapes in JSON only what `JSON.stringify` escapes, so an answer has the same bytes as before. The encoders of .NET
/// escape more, for example every emoji. Half of a character pair, which UTF-8 cannot hold, is escaped by its number.
/// </summary>
internal sealed class NodeJsonEncoder : JavaScriptEncoder
{
    private const char FirstPrintable = ' ';
    private const int FirstSurrogate = 0xD800;
    private const int Surrogates = 0x800;

    /// <inheritdoc />
    public override int MaxOutputCharactersPerInputCharacter => 6;

    /// <inheritdoc />
    public override unsafe int FindFirstCharacterToEncode(char* text, int textLength) =>
        new ReadOnlySpan<char>(text, textLength).IndexOfAny(Escaped);

    /// <inheritdoc />
    public override OperationStatus Encode(
        ReadOnlySpan<char> source,
        Span<char> destination,
        out int charsConsumed,
        out int charsWritten,
        bool isFinalBlock = true
    )
    {
        charsConsumed = 0;
        charsWritten = 0;
        while (charsConsumed < source.Length)
        {
            var status = Rune.DecodeFromUtf16(source[charsConsumed..], out var rune, out var length);
            var free = destination[charsWritten..];
            var half = source[charsConsumed];
            var fits =
                status == OperationStatus.Done
                    ? TryWrite(rune.Value, free, out var written)
                    : free.TryWrite(CultureInfo.InvariantCulture, $"\\u{(int)half:x4}", out written);
            if (!fits)
            {
                return OperationStatus.DestinationTooSmall;
            }

            charsConsumed += length;
            charsWritten += written;
        }

        return OperationStatus.Done;
    }

    /// <inheritdoc />
    public override unsafe bool TryEncodeUnicodeScalar(
        int unicodeScalar,
        char* buffer,
        int bufferLength,
        out int numberOfCharactersWritten
    ) => TryWrite(unicodeScalar, new Span<char>(buffer, bufferLength), out numberOfCharactersWritten);

    /// <inheritdoc />
    public override bool WillEncode(int unicodeScalar) => unicodeScalar is < FirstPrintable or '"' or '\\';

    private static readonly SearchValues<char> Escaped = SearchValues.Create([
        .. Enumerable.Range(0, FirstPrintable).Select(code => (char)code),
        '"',
        '\\',
        .. Enumerable.Range(FirstSurrogate, Surrogates).Select(code => (char)code),
    ]);

    private static bool TryWrite(int unicodeScalar, Span<char> output, out int written)
    {
        var escape = ShortEscape(unicodeScalar);
        if (escape is not null)
        {
            written = escape.Length;

            return escape.TryCopyTo(output);
        }

        return unicodeScalar < FirstPrintable
            ? output.TryWrite(CultureInfo.InvariantCulture, $"\\u{unicodeScalar:x4}", out written)
            : new Rune(unicodeScalar).TryEncodeToUtf16(output, out written);
    }

    private static string? ShortEscape(int unicodeScalar) =>
        unicodeScalar switch
        {
            '"' => "\\\"",
            '\\' => "\\\\",
            '\b' => "\\b",
            '\f' => "\\f",
            '\n' => "\\n",
            '\r' => "\\r",
            '\t' => "\\t",
            _ => null,
        };
}
