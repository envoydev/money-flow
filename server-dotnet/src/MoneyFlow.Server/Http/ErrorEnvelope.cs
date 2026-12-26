using System.Text.Json.Serialization;

namespace MoneyFlow.Server.Http;

/// <summary>The body of every error answer.</summary>
/// <param name="Error">What went wrong.</param>
internal sealed record ErrorEnvelope(ErrorDetails Error)
{
    /// <summary>Makes the body of an error with no reason.</summary>
    /// <param name="code">The kind of error.</param>
    /// <param name="message">The text.</param>
    /// <returns>The body.</returns>
    public static ErrorEnvelope Of(ErrorCode code, string message) =>
        new(new ErrorDetails(ApiJson.Name(code), message, null, null));

    /// <summary>Makes the body of a refusal.</summary>
    /// <param name="error">The refusal.</param>
    /// <returns>The body.</returns>
    public static ErrorEnvelope Of(ApiError error) =>
        new(
            new ErrorDetails(
                ApiJson.Name(error.Code),
                error.Message,
                error.Reason is { } reason ? ApiJson.Name(reason) : null,
                error.Reason is null ? null : error.Params
            )
        );
}

/// <summary>What went wrong.</summary>
internal sealed record ErrorDetails(
    string Code,
    string Message,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Reason,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyDictionary<string, long>? Params
);
