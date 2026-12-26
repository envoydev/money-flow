using System.Globalization;

namespace MoneyFlow.Server.Http;

/// <summary>Lets each caller try 5 times a minute, and tells them so in the headers.</summary>
/// <param name="time">The clock.</param>
internal sealed class RequestLimit(TimeProvider time)
{
    public const int Tries = 5;

    /// <summary>The caller that was away longest is forgotten first, so many names cannot fill the memory.</summary>
    public const int MaxCallers = 5000;

    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);

    private readonly Lock _oneAtATime = new();
    private readonly Dictionary<string, LinkedListNode<Caller>> _callers = new(StringComparer.Ordinal);
    private readonly LinkedList<Caller> _byLastTry = new();

    /// <summary>Counts one try.</summary>
    /// <param name="response">Gets the headers.</param>
    /// <param name="key">Who tries.</param>
    /// <exception cref="ApiError">The caller tried too often.</exception>
    public void Count(HttpResponse response, string key)
    {
        var (tries, left) = Count(key);
        var seconds = Math.Ceiling(left.TotalSeconds).ToString(CultureInfo.InvariantCulture);
        response.Headers["x-ratelimit-limit"] = Tries.ToString(CultureInfo.InvariantCulture);
        response.Headers["x-ratelimit-remaining"] = Math.Max(0, Tries - tries).ToString(CultureInfo.InvariantCulture);
        response.Headers["x-ratelimit-reset"] = seconds;
        if (tries > Tries)
        {
            response.Headers.RetryAfter = seconds;

            throw new ApiError(
                StatusCodes.Status429TooManyRequests,
                ErrorCode.RateLimited,
                "Too many attempts. Wait a minute and try again."
            );
        }
    }

    private (int Tries, TimeSpan Left) Count(string key)
    {
        var now = time.GetTimestamp();
        lock (_oneAtATime)
        {
            var caller = _callers.TryGetValue(key, out var node) ? node.Value : new Caller(key, 0, now);
            var past = time.GetElapsedTime(caller.Since, now);
            caller = past >= Window ? new Caller(key, 1, now) : caller with { Tries = caller.Tries + 1 };
            Remember(caller, node);

            return (caller.Tries, past >= Window ? Window : Window - past);
        }
    }

    private void Remember(Caller caller, LinkedListNode<Caller>? node)
    {
        if (node is not null)
        {
            _byLastTry.Remove(node);
        }
        else if (_callers.Count == MaxCallers && _byLastTry.First is { } oldest)
        {
            _callers.Remove(oldest.Value.Key);
            _byLastTry.RemoveFirst();
        }

        _callers[caller.Key] = _byLastTry.AddLast(caller);
    }

    private sealed record Caller(string Key, int Tries, long Since);
}
