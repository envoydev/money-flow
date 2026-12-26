namespace MoneyFlow.Server.Http;

/// <summary>Sets the headers that answers have beside their own.</summary>
internal static class AnswerHeaders
{
    public const int KeepAliveSeconds = 5;

    /// <summary>Says whether the connection stays open, which Kestrel leaves unsaid.</summary>
    /// <param name="context">The request.</param>
    /// <param name="next">The rest of the pipeline.</param>
    /// <returns>A task that ends with the answer.</returns>
    public static Task SetConnectionAsync(HttpContext context, RequestDelegate next)
    {
        SetOnStart(context, SetConnection);

        return next(context);
    }

    /// <summary>Tells the browser to guess no type, send no referrer, show no frame and index nothing.</summary>
    /// <param name="context">The request.</param>
    /// <param name="next">The rest of the pipeline.</param>
    /// <returns>A task that ends with the answer.</returns>
    public static Task SetSecurityAsync(HttpContext context, RequestDelegate next)
    {
        SetOnStart(context, static response =>
        {
            response.Headers.XContentTypeOptions = "nosniff";
            response.Headers["Referrer-Policy"] = "no-referrer";
            response.Headers.XFrameOptions = "DENY";
            response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        });

        return next(context);
    }

    private static void SetOnStart(HttpContext context, Action<HttpResponse> set) =>
        context.Response.OnStarting(() =>
        {
            set(context.Response);

            return Task.CompletedTask;
        });

    private static void SetConnection(HttpResponse response)
    {
        if (response.Headers.Connection.Count > 0)
        {
            return;
        }

        var keepsAlive = KeepsAlive(response.HttpContext.Request);
        response.Headers.Connection = keepsAlive ? "keep-alive" : "close";
        if (keepsAlive)
        {
            response.Headers.KeepAlive = $"timeout={KeepAliveSeconds}";
        }
    }

    private static bool KeepsAlive(HttpRequest request)
    {
        var asked = request.Headers.Connection.ToString();

        return HttpProtocol.IsHttp11(request.Protocol)
            ? !asked.Contains("close", StringComparison.OrdinalIgnoreCase)
            : asked.Contains("keep-alive", StringComparison.OrdinalIgnoreCase);
    }
}
