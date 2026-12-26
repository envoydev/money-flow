using System.Text.Json;
using System.Text.Json.Serialization;

namespace MoneyFlow.Server.Http;

/// <summary>How the API writes JSON: camel case names in the order of the record, and the escapes of the browser.</summary>
internal static class ApiJson
{
    public const string ContentType = "application/json; charset=utf-8";

    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = new NodeJsonEncoder(),
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower) },
    };

    /// <summary>Spells an enum name as the API does.</summary>
    /// <param name="value">The value.</param>
    /// <returns>The name in snake case.</returns>
    public static string Name(Enum value) => JsonNamingPolicy.SnakeCaseLower.ConvertName(value.ToString());

    /// <summary>Sends an object as the whole answer.</summary>
    /// <typeparam name="T">Its type.</typeparam>
    /// <param name="response">The answer.</param>
    /// <param name="status">The HTTP status.</param>
    /// <param name="body">The object.</param>
    /// <returns>A task that ends when the answer is written.</returns>
    public static async Task WriteAsync<T>(HttpResponse response, int status, T body)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(body, Options);
        response.StatusCode = status;
        response.ContentType = ContentType;
        response.ContentLength = bytes.Length;
        await response.Body.WriteAsync(bytes);
    }
}
