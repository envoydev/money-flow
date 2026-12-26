using System.Globalization;
using System.Text;

namespace MoneyFlow.Server.Http;

/// <summary>Decodes `%XX` escapes and tells a broken one, which the decoders of .NET leave in the text.</summary>
internal static class PercentText
{
    private const int EscapeLength = 3;

    private static readonly UTF8Encoding Strict = new(
        encoderShouldEmitUTF8Identifier: false,
        throwOnInvalidBytes: true
    );

    /// <summary>Decodes a text.</summary>
    /// <param name="text">The text.</param>
    /// <returns>The decoded text, or null when an escape is cut or its bytes are not UTF-8.</returns>
    public static string? Decode(string text)
    {
        if (!text.Contains('%', StringComparison.Ordinal))
        {
            return text;
        }

        var decoded = new StringBuilder(text.Length);
        for (var i = 0; i < text.Length; )
        {
            if (text[i] != '%')
            {
                decoded.Append(text[i++]);
                continue;
            }

            if (ReadEscapes(text, i) is not { } bytes || Utf8(bytes) is not { } part)
            {
                return null;
            }

            decoded.Append(part);
            i += bytes.Count * EscapeLength;
        }

        return decoded.ToString();
    }

    private static List<byte>? ReadEscapes(string text, int start)
    {
        var bytes = new List<byte>();
        for (var i = start; i < text.Length && text[i] == '%'; i += EscapeLength)
        {
            if (
                i + EscapeLength > text.Length
                || !char.IsAsciiHexDigit(text[i + 1])
                || !char.IsAsciiHexDigit(text[i + 2])
            )
            {
                return null;
            }

            bytes.Add(byte.Parse(text.AsSpan(i + 1, 2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture));
        }

        return bytes;
    }

    private static string? Utf8(List<byte> bytes)
    {
        try
        {
            return Strict.GetString([.. bytes]);
        }
        catch (DecoderFallbackException)
        {
            return null;
        }
    }
}
