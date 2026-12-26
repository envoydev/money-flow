using Microsoft.AspNetCore.Http.Features;

namespace MoneyFlow.Server.Http;

/// <summary>
/// The path and the query as the client sent them. The path of ASP.NET Core is cleaned up already (`/a/../b`, broken
/// escapes), and the API refuses such a path.
/// </summary>
/// <param name="RawPath">The path with its escapes.</param>
/// <param name="Query">The text after the question mark.</param>
internal sealed record RequestTarget(string RawPath, string Query)
{
    private const string SchemeMark = "://";
    private const string EscapedSlash = "%2F";

    /// <summary>Reads the target of a request.</summary>
    /// <param name="context">The request.</param>
    /// <returns>Its path and query.</returns>
    public static RequestTarget Of(HttpContext context)
    {
        var target = WithoutOrigin(context.Features.GetRequiredFeature<IHttpRequestFeature>().RawTarget);
        var end = target.AsSpan().IndexOfAny('?', '#');

        return end < 0
            ? new RequestTarget(target, string.Empty)
            : new RequestTarget(target[..end], target[(end + 1)..]);
    }

    /// <summary>Decodes the path segment by segment, so an escaped slash never splits one.</summary>
    /// <returns>The path for the router, or null when an escape is broken.</returns>
    public string? DecodedPath()
    {
        var segments = RawPath.Split('/');
        for (var i = 0; i < segments.Length; i++)
        {
            if (PercentText.Decode(segments[i]) is not { } decoded)
            {
                return null;
            }

            segments[i] = decoded.Replace("/", EscapedSlash, StringComparison.Ordinal);
        }

        return string.Join('/', segments);
    }

    private static string WithoutOrigin(string target)
    {
        var scheme = target.StartsWith('/') ? -1 : target.IndexOf(SchemeMark, StringComparison.Ordinal);
        if (scheme < 0)
        {
            return target;
        }

        var path = target.IndexOf('/', scheme + SchemeMark.Length);

        return path < 0 ? "/" : target[path..];
    }
}
