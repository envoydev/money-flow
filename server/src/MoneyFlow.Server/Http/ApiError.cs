namespace MoneyFlow.Server.Http;

/// <summary>A refusal that the client hears about, with its status, its code and its message.</summary>
/// <param name="status">The HTTP status.</param>
/// <param name="code">The kind of error.</param>
/// <param name="message">A text for a person who reads the answer; the web shows its own.</param>
internal sealed class ApiError(int status, ErrorCode code, string message) : Exception(message)
{
    public int Status { get; } = status;

    public ErrorCode Code { get; } = code;

    public Reason? Reason { get; init; }

    /// <summary>Numbers only, so no input of the user travels in a refusal.</summary>
    public IReadOnlyDictionary<string, long>? Params { get; init; }

    /// <summary>The database error behind the refusal; the log gets the name of its constraint alone.</summary>
    public Exception? Cause { get; init; }

    /// <summary>Tells the client to open a new connection, because the rest of the body was not read.</summary>
    public bool ClosesConnection { get; init; }

    /// <summary>Refuses a request that breaks a rule.</summary>
    /// <param name="reason">The rule.</param>
    /// <param name="message">The text.</param>
    /// <param name="cause">The database error behind it.</param>
    /// <returns>A 400.</returns>
    public static ApiError Invalid(Reason reason, string message, Exception? cause = null) =>
        new(StatusCodes.Status400BadRequest, ErrorCode.ValidationFailed, message) { Reason = reason, Cause = cause };

    /// <summary>Refuses a text or a list that is over a limit.</summary>
    /// <param name="reason">The rule.</param>
    /// <param name="message">The text.</param>
    /// <param name="max">The limit, sent as `max`.</param>
    /// <returns>A 400.</returns>
    public static ApiError OverLimit(Reason reason, string message, long max) =>
        new(StatusCodes.Status400BadRequest, ErrorCode.ValidationFailed, message)
        {
            Reason = reason,
            Params = new Dictionary<string, long>(StringComparer.Ordinal) { ["max"] = max },
        };

    /// <summary>Refuses a request whose shape is wrong, with no word about where.</summary>
    /// <returns>A 400.</returns>
    public static ApiError WrongShape() => Invalid(Http.Reason.RequestInvalid, "The request is not valid.");

    /// <summary>Answers that a row does not exist, which is also the answer for a row of another user.</summary>
    /// <param name="reason">What is missing.</param>
    /// <param name="message">The text.</param>
    /// <returns>A 404.</returns>
    public static ApiError Missing(Reason reason, string message) =>
        new(StatusCodes.Status404NotFound, ErrorCode.NotFound, message) { Reason = reason };

    /// <summary>Refuses a request that clashes with the stored data.</summary>
    /// <param name="reason">The clash.</param>
    /// <param name="message">The text.</param>
    /// <param name="cause">The database error behind it.</param>
    /// <returns>A 409.</returns>
    public static ApiError Clash(Reason reason, string message, Exception? cause = null) =>
        new(StatusCodes.Status409Conflict, ErrorCode.Conflict, message) { Reason = reason, Cause = cause };
}
