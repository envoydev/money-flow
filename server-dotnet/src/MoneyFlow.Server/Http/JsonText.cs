using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace MoneyFlow.Server.Http;

/// <summary>Reads the texts of a JSON body. Unlike .NET, a browser may send half of a surrogate pair as an escape.</summary>
internal static class JsonText
{
    private const int EscapeDigits = 4;

    /// <summary>Reads a text.</summary>
    /// <param name="element">A JSON string.</param>
    /// <returns>Its text.</returns>
    public static string Of(JsonElement element)
    {
        var raw = element.GetRawText();

        return Unescape(raw.AsSpan(1, raw.Length - 2));
    }

    /// <summary>Reads the name of a property.</summary>
    /// <param name="property">The property.</param>
    /// <returns>Its name.</returns>
    public static string NameOf(JsonProperty property) =>
        Unescape(Encoding.UTF8.GetString(JsonMarshal.GetRawUtf8PropertyName(property)));

    private static string Unescape(ReadOnlySpan<char> raw)
    {
        if (!raw.Contains('\\'))
        {
            return raw.ToString();
        }

        var text = new StringBuilder(raw.Length);
        for (var i = 0; i < raw.Length; i++)
        {
            if (raw[i] != '\\')
            {
                text.Append(raw[i]);
                continue;
            }

            i++;
            text.Append(Escaped(raw[i..]));
            i += raw[i] == 'u' ? EscapeDigits : 0;
        }

        return text.ToString();
    }

    private static char Escaped(ReadOnlySpan<char> escape) =>
        escape[0] switch
        {
            'b' => '\b',
            'f' => '\f',
            'n' => '\n',
            'r' => '\r',
            't' => '\t',
            'u' => (char)
                ushort.Parse(
                    escape.Slice(1, EscapeDigits),
                    NumberStyles.AllowHexSpecifier,
                    CultureInfo.InvariantCulture
                ),
            _ => escape[0],
        };
}
