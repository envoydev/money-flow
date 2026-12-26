using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Time.Testing;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Tests.Http;

public sealed class RequestLimitTests
{
    private readonly FakeTimeProvider _time = new();
    private readonly RequestLimit _limit;

    public RequestLimitTests() => _limit = new RequestLimit(_time);

    [Fact]
    public void Count_Down_And_Refuse_The_Sixth_When_One_Caller_Tries()
    {
        string[] remaining = [.. Enumerable.Range(0, 5).Select(_ => Try("a")["x-ratelimit-remaining"].ToString())];
        _time.Advance(TimeSpan.FromSeconds(20.5));
        var response = new DefaultHttpContext().Response;

        var error = Assert.Throws<ApiError>(() => _limit.Count(response, "a"));

        Assert.Equal(["4", "3", "2", "1", "0"], remaining);
        Assert.Equal(429, error.Status);
        Assert.Equal("5", response.Headers["x-ratelimit-limit"]);
        Assert.Equal("0", response.Headers["x-ratelimit-remaining"]);
        Assert.Equal("40", response.Headers["x-ratelimit-reset"]);
        Assert.Equal("40", response.Headers.RetryAfter);
    }

    [Fact]
    public void Start_Again_When_A_Minute_Is_Over()
    {
        TryOften("a", 5);
        _time.Advance(TimeSpan.FromMinutes(1));

        Assert.Equal("4", Try("a")["x-ratelimit-remaining"]);
    }

    [Fact]
    public void Count_Each_Caller_Alone_When_There_Are_Two()
    {
        TryOften("a", 5);

        Assert.Equal("4", Try("b")["x-ratelimit-remaining"]);
    }

    [Fact]
    public void Forget_The_Caller_That_Was_Away_Longest_When_There_Are_Too_Many()
    {
        TryOften("first", 5);
        TryOften("second", 5);
        for (var i = 0; i < RequestLimit.MaxCallers - 1; i++)
        {
            Try($"other {i}");
        }

        Assert.Throws<ApiError>(() => Try("second"));
        Assert.Equal("4", Try("first")["x-ratelimit-remaining"]);
    }

    [Fact]
    public void Lose_No_Try_When_Many_Come_At_Once()
    {
        var refused = 0;
        Parallel.For(0, 1000, _ =>
        {
            try
            {
                Try("a");
            }
            catch (ApiError)
            {
                Interlocked.Increment(ref refused);
            }
        });

        Assert.Equal(995, refused);
    }

    private IHeaderDictionary Try(string key)
    {
        var response = new DefaultHttpContext().Response;
        _limit.Count(response, key);

        return response.Headers;
    }

    private void TryOften(string key, int times)
    {
        for (var i = 0; i < times; i++)
        {
            Try(key);
        }
    }
}
