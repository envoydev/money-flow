using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MoneyFlow.Server.Http;

/// <summary>Reads the body and the query before the route runs, and refuses what no route takes.</summary>
/// <param name="next">The rest of the pipeline.</param>
internal sealed partial class RequestInputReader(RequestDelegate next)
{
    private const int BodyLimit = 16 * 1024;
    private const string JsonType = "application/json";

    private static readonly JsonDocumentOptions NoDepthLimit = new() { MaxDepth = BodyLimit + 1 };

    /// <summary>Handles one request.</summary>
    /// <param name="context">The request.</param>
    /// <returns>A task that ends with the answer.</returns>
    /// <exception cref="ApiError">The body is too long, no JSON, or holds a NUL character.</exception>
    public async Task InvokeAsync(HttpContext context)
    {
        var body = CanHaveBody(context.Request.Method) ? await ReadBodyAsync(context) : null;
        var query = QueryFields.Parse(RequestTarget.Of(context).Query);
        if (query.Values.Any(value => value.Contains('\0')) || (body is { } json && HoldsNul(json)))
        {
            throw ApiError.Invalid(Reason.RequestInvalid, "A text must not hold a NUL character.");
        }

        context.Features.Set(new RequestInput(body, query));
        await next(context);
    }

    private static bool CanHaveBody(string method) => method is "POST" or "PUT" or "PATCH" or "DELETE" or "OPTIONS";

    private static async Task<JsonElement?> ReadBodyAsync(HttpContext context)
    {
        var request = context.Request;
        if (request.ContentType is not { } contentType)
        {
            var isEmpty = request.Headers.TransferEncoding.Count == 0 && request.ContentLength is null or 0;

            return isEmpty || context.GetEndpoint() is null ? null : throw UnsupportedType();
        }

        var mediaType = MediaType().Match(contentType);
        if (!mediaType.Success)
        {
            throw UnsupportedType();
        }

        if (!mediaType.Groups[1].Value.Equals(JsonType, StringComparison.OrdinalIgnoreCase))
        {
            return context.GetEndpoint() is null ? null : throw UnsupportedType();
        }

        return ParseJson(await ReadTextAsync(request));
    }

    private static async Task<string> ReadTextAsync(HttpRequest request)
    {
        if (request.ContentLength > BodyLimit)
        {
            throw TooLarge();
        }

        var bytes = new byte[BodyLimit + 1];
        var length = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, throwOnEndOfStream: false);

        return length > BodyLimit ? throw TooLarge() : Encoding.UTF8.GetString(bytes, 0, length);
    }

    private static JsonElement ParseJson(string text)
    {
        try
        {
            var json = JsonElement.Parse(text.StartsWith('\uFEFF') ? text[1..] : text, NoDepthLimit);

            return HoldsPrototype(json) ? throw NoJson() : json;
        }
        catch (JsonException)
        {
            throw NoJson();
        }
    }

    /// <summary>Such a key could change the prototype of an object in JavaScript, so the API never took it.</summary>
    private static bool HoldsPrototype(JsonElement json) =>
        Nested(json)
            .Where(value => value.ValueKind == JsonValueKind.Object)
            .SelectMany(value => value.EnumerateObject())
            .Any(property =>
                JsonText.NameOf(property) switch
                {
                    "__proto__" => true,
                    "constructor" => property.Value.ValueKind == JsonValueKind.Object
                        && property.Value.EnumerateObject().Any(inner => JsonText.NameOf(inner) == "prototype"),
                    _ => false,
                }
            );

    private static bool HoldsNul(JsonElement json) =>
        Nested(json).Any(value => value.ValueKind == JsonValueKind.String && JsonText.Of(value).Contains('\0'));

    /// <summary>Walks a value and all inside it with no recursion, because a small body can nest thousands deep.</summary>
    private static IEnumerable<JsonElement> Nested(JsonElement json)
    {
        var open = new Stack<JsonElement>([json]);
        while (open.TryPop(out var value))
        {
            yield return value;
            var inner = value.ValueKind switch
            {
                JsonValueKind.Object => value.EnumerateObject().Select(property => property.Value),
                JsonValueKind.Array => value.EnumerateArray(),
                _ => Enumerable.Empty<JsonElement>(),
            };
            foreach (var one in inner)
            {
                open.Push(one);
            }
        }
    }

    private static ApiError UnsupportedType() =>
        new(
            StatusCodes.Status415UnsupportedMediaType,
            ErrorCode.UnsupportedMediaType,
            "Send the request body as JSON."
        );

    private static ApiError TooLarge() =>
        new(StatusCodes.Status413PayloadTooLarge, ErrorCode.PayloadTooLarge, "The request body is too large.")
        {
            ClosesConnection = true,
        };

    private static ApiError NoJson() =>
        new(StatusCodes.Status400BadRequest, ErrorCode.ValidationFailed, "The request is not valid.")
        {
            ClosesConnection = true,
        };

    [GeneratedRegex(@"\A\s*([\w!#$%&'*+.^`|~-]+/[\w!#$%&'*+.^`|~-]+)\s*(?:;.*)?\z", RegexOptions.ECMAScript)]
    private static partial Regex MediaType();
}
