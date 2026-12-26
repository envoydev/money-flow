using System.Net;
using System.Text.Json;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>What the server answered.</summary>
internal sealed record TestAnswer(HttpStatusCode Status, IReadOnlyDictionary<string, string[]> Headers, string Text)
{
    /// <summary>The body as JSON.</summary>
    public JsonElement Json => JsonElement.Parse(Text);

    /// <summary>The `code` of an error answer.</summary>
    public string? Code => Error("code");

    /// <summary>The `reason` of an error answer, or null when it has none.</summary>
    public string? Reason => Error("reason");

    /// <summary>Reads a header.</summary>
    /// <param name="name">Its name in any case.</param>
    /// <returns>Its values joined, or null when it is missing.</returns>
    public string? Header(string name) => Headers.TryGetValue(name, out var values) ? string.Join(", ", values) : null;

    /// <summary>Finds a cookie that the answer sets.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>The whole text of the cookie, or null.</returns>
    public string? Cookie(string name) =>
        Headers
            .GetValueOrDefault("Set-Cookie", [])
            .SingleOrDefault(cookie => cookie.StartsWith($"{name}=", StringComparison.Ordinal));

    /// <summary>Reads the value of a cookie that the answer sets.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>The value, or an empty text when the cookie is missing.</returns>
    public string CookieValue(string name) => Cookie(name)?.Split(';')[0][(name.Length + 1)..] ?? string.Empty;

    /// <summary>Reads the answer of a client.</summary>
    /// <param name="response">The answer.</param>
    /// <returns>Its parts.</returns>
    public static async Task<TestAnswer> OfAsync(HttpResponseMessage response)
    {
        var headers = response
            .Headers.Concat(response.Content.Headers)
            .ToDictionary(header => header.Key, header => header.Value.ToArray(), StringComparer.OrdinalIgnoreCase);

        return new TestAnswer(response.StatusCode, headers, await response.Content.ReadAsStringAsync());
    }

    private string? Error(string name) =>
        Json.GetProperty("error").TryGetProperty(name, out var value) ? value.GetString() : null;
}
