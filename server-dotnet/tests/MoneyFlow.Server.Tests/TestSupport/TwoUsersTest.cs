using System.Net;
using System.Text.Json;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>A test of a feature with two signed-in users, on an app and a database with no other rows.</summary>
public abstract class TwoUsersTest(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private protected TestDatabase Test { get; } = test;

    private protected TestApp App { get; private set; } = null!;

    private protected TestUser Alice { get; private set; } = null!;

    private protected TestUser Bob { get; private set; } = null!;

    private protected TestSession AsAlice { get; private set; } = null!;

    private protected TestSession AsBob { get; private set; } = null!;

    public virtual async ValueTask InitializeAsync()
    {
        await Test.ClearUsersAsync();
        Alice = await TestUsers.AddAsync(Test.Database, "alice");
        Bob = await TestUsers.AddAsync(Test.Database, "bob");
        App = await TestApp.StartAsync(Test);
        AsAlice = await TestSession.StartAsync(App, Alice);
        AsBob = await TestSession.StartAsync(App, Bob);
    }

    public virtual async ValueTask DisposeAsync()
    {
        await App.DisposeAsync();
        GC.SuppressFinalize(this);
    }

    /// <summary>Runs an INSERT that ends with `RETURNING id`.</summary>
    private protected async Task<long> InsertAsync(string sql, params object?[] values) =>
        Assert.Single(await Test.Database.QueryAsync(sql, row => row.Number("id"), values));

    private protected static JsonElement BodyOf(TestAnswer answer, HttpStatusCode expected)
    {
        Assert.Equal(expected, answer.Status);

        return JsonElement.Parse(answer.Text);
    }

    private protected static void AssertRefused(TestAnswer answer, HttpStatusCode status, string? reason)
    {
        Assert.Equal((status, reason), (answer.Status, answer.Reason));
    }
}
