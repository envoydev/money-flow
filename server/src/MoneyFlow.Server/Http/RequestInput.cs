using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace MoneyFlow.Server.Http;

/// <summary>What a request sends: its JSON body and its query, both free of NUL characters.</summary>
/// <param name="Body">The body, or null when there is none.</param>
/// <param name="Query">The query.</param>
internal sealed record RequestInput(JsonElement? Body, QueryFields Query)
{
    /// <summary>Lets a route take the input as a parameter.</summary>
    /// <param name="context">The request.</param>
    /// <returns>The input that the pipeline read.</returns>
    public static ValueTask<RequestInput?> BindAsync(HttpContext context) =>
        ValueTask.FromResult<RequestInput?>(context.Features.GetRequiredFeature<RequestInput>());

    /// <summary>Opens the body as an object.</summary>
    /// <param name="known">The names it can have.</param>
    /// <returns>Its fields.</returns>
    /// <exception cref="ApiError">It is missing, no object, or has another field.</exception>
    public BodyFields Fields(params ReadOnlySpan<string> known) => BodyFields.Of(Body, known);
}
