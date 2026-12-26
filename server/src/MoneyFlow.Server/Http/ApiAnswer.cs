namespace MoneyFlow.Server.Http;

/// <summary>What a route answers when it did what was asked.</summary>
internal static class ApiAnswer
{
    /// <summary>Answers 200 with a body.</summary>
    /// <typeparam name="T">The type of the body.</typeparam>
    /// <param name="body">The body.</param>
    /// <returns>The answer.</returns>
    public static IResult Ok<T>(T body) => new JsonAnswer<T>(StatusCodes.Status200OK, body);

    /// <summary>Answers 201 with the new row.</summary>
    /// <inheritdoc cref="Ok{T}" />
    public static IResult Created<T>(T body) => new JsonAnswer<T>(StatusCodes.Status201Created, body);

    /// <summary>Answers 202 with no body: the work goes on after the answer.</summary>
    /// <returns>The answer.</returns>
    public static IResult Accepted() => Results.StatusCode(StatusCodes.Status202Accepted);

    /// <summary>Answers 503: the server runs, and something it needs does not.</summary>
    /// <param name="error">What the client hears.</param>
    /// <returns>The answer.</returns>
    public static IResult Unavailable(ErrorEnvelope error) =>
        new JsonAnswer<ErrorEnvelope>(StatusCodes.Status503ServiceUnavailable, error);

    /// <summary>Answers 204 with no body.</summary>
    /// <returns>The answer.</returns>
    public static IResult NoContent() => Results.NoContent();

    private sealed class JsonAnswer<T>(int status, T body) : IResult
    {
        public Task ExecuteAsync(HttpContext httpContext) => ApiJson.WriteAsync(httpContext.Response, status, body);
    }
}
