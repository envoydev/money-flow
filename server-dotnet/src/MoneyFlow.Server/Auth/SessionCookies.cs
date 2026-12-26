using System.Globalization;

namespace MoneyFlow.Server.Auth;

/// <summary>The cookie of the session and the cookie that Angular reads the XSRF token from.</summary>
internal static class SessionCookies
{
    private const string Session = "mf_session";
    private const string Xsrf = "XSRF-TOKEN";
    private const string SessionPath = "/api";
    private const string XsrfPath = "/";

    // A script never reads the session; it must read the XSRF token, to send it back in a header.
    private const string SessionFlags = "HttpOnly; Secure; SameSite=Strict";
    private const string XsrfFlags = "Secure; SameSite=Strict";
    private const string Ended = "Max-Age=0";
    private const string EndedLongAgo = "Expires=Thu, 01 Jan 1970 00:00:00 GMT; ";

    private static readonly string FullTime = string.Create(
        CultureInfo.InvariantCulture,
        $"Max-Age={SessionStore.SessionSeconds}"
    );

    public static string? ReadSession(HttpRequest request) => Read(request, Session);

    public static string? ReadXsrf(HttpRequest request) => Read(request, Xsrf);

    /// <summary>Sends the session token for its full time.</summary>
    /// <param name="response">The answer.</param>
    /// <param name="token">The token.</param>
    public static void SetSession(HttpResponse response, string token) =>
        Set(response, Session, $"{token}; {FullTime}; Path={SessionPath}; {SessionFlags}");

    /// <summary>Sends the XSRF token for the full time of a session.</summary>
    /// <param name="response">The answer.</param>
    /// <param name="token">The token.</param>
    public static void SetXsrf(HttpResponse response, string token) =>
        Set(response, Xsrf, $"{token}; {FullTime}; Path={XsrfPath}; {XsrfFlags}");

    /// <summary>Removes both cookies.</summary>
    /// <param name="response">The answer.</param>
    public static void Clear(HttpResponse response)
    {
        Set(response, Session, $"; {Ended}; Path={SessionPath}; {EndedLongAgo}{SessionFlags}");
        Set(response, Xsrf, $"; {Ended}; Path={XsrfPath}; {EndedLongAgo}{XsrfFlags}");
    }

    /// <summary>The first cookie of a name counts, and an empty one is none.</summary>
    private static string? Read(HttpRequest request, string name)
    {
        foreach (var part in request.Headers.Cookie.ToString().Split(';'))
        {
            var split = part.IndexOf('=', StringComparison.Ordinal);
            if (split > 0 && part[..split].Trim() == name)
            {
                var value = part[(split + 1)..].Trim();

                return value.Length == 0 ? null : value;
            }
        }

        return null;
    }

    /// <summary>A later value of one cookie takes the place of the earlier one.</summary>
    private static void Set(HttpResponse response, string name, string value)
    {
        var start = $"{name}=";
        List<string?> cookies = [.. response.Headers.SetCookie];
        var place = cookies.FindIndex(cookie => cookie?.StartsWith(start, StringComparison.Ordinal) == true);
        if (place < 0)
        {
            cookies.Add(start + value);
        }
        else
        {
            cookies[place] = start + value;
        }

        response.Headers.SetCookie = cookies.ToArray();
    }
}
