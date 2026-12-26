using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Names;

/// <summary>Adds and changes invented categories and labels.</summary>
public abstract class NameTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string Categories = "categories";
    protected const string Labels = "labels";

    private protected Task<TestAnswer> AddAsync(string kind, object body, TestSession? who = null) =>
        (who ?? AsAlice).SendAsync("POST", $"/api/{kind}", body);

    private protected Task<TestAnswer> ChangeAsync(string kind, object body) =>
        AsAlice.SendAsync("PATCH", $"/api/{kind}", body);

    /// <summary>Gives every stored name of every user with one of its other fields, for example `ZZ-Car=car`.</summary>
    private protected async Task<string> StoredAsync(string kind, string column = "name_uk")
    {
        var rows = await Test.Database.QueryAsync(
            $"SELECT name, {column} AS other FROM {(kind == Categories ? "categories" : "tags")} ORDER BY id",
            row => $"{row.Text("name")}={row.TextOrNull("other")}"
        );

        return string.Join(", ", rows);
    }
}
