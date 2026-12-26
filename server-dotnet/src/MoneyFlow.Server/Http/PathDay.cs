namespace MoneyFlow.Server.Http;

/// <summary>The `{start}` in the path of a request: the first day of a period.</summary>
/// <param name="Value">The day.</param>
internal readonly record struct PathDay(string Value)
{
    private const string Place = "start";

    /// <summary>Lets a route take the day as a parameter.</summary>
    /// <param name="context">The request.</param>
    /// <returns>The day.</returns>
    /// <exception cref="ApiError">The text is no day.</exception>
    public static ValueTask<PathDay> BindAsync(HttpContext context)
    {
        var text = context.GetRouteValue(Place) as string ?? string.Empty;

        return DayText.HasShape(text)
            ? ValueTask.FromResult(new PathDay(DayText.Real(text, Place)))
            : throw ApiError.WrongShape();
    }
}
