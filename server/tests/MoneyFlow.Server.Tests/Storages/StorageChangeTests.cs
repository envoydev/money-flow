using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Storages;

public sealed class StorageChangeTests(TestDatabase test) : StorageTest(test)
{
    private const string Missing = "storage_missing";

    [Fact]
    public async Task Keep_The_Kind_And_The_Balances_When_The_Name_Changes()
    {
        var id = await AddStorageAsync("Bank", 5000);

        await ChangeAsync(id, new { name = " New bank " });

        Assert.Equal(OneStorage(id, "New bank", archived: false), await ListAsync());
    }

    [Fact]
    public async Task Answer_409_When_Another_Storage_Has_The_Name()
    {
        await AddStorageAsync("Bank");
        var id = await AddStorageAsync("Other");

        var answer = await AsAlice.SendAsync("PATCH", $"{Path}/{id}", new { name = "Bank" });

        AssertRefused(answer, HttpStatusCode.Conflict, "storage_name_taken");
        await ChangeAsync(id, new { name = "Other" });
    }

    [Fact]
    public async Task Restore_The_Storage_When_It_Was_Archived()
    {
        var id = await AddStorageAsync("Bank", 5000);

        await ChangeAsync(id, new { archived = true });
        Assert.Equal(OneStorage(id, "Bank", archived: true), await ListAsync());
        await ChangeAsync(id, new { archived = false });
        Assert.Equal(OneStorage(id, "Bank", archived: false), await ListAsync());
        await ChangeAsync(id, new { name = "Old bank", archived = true });
        Assert.Equal(OneStorage(id, "Old bank", archived: true), await ListAsync());
    }

    [Theory]
    [InlineData("{}", "request_invalid")]
    [InlineData("""{"name":"  "}""", "name_blank")]
    [InlineData("""{"kind":"vault"}""", "request_invalid")]
    [InlineData("""{"balance":100}""", "request_invalid")]
    [InlineData("""{"archived":null}""", "request_invalid")]
    [InlineData("""{"archived":"true"}""", "request_invalid")]
    public async Task Answer_400_When_The_Change_Breaks_A_Rule(string body, string reason)
    {
        var id = await AddStorageAsync("Bank", 5000);

        var answer = await AsAlice.SendAsync("PATCH", $"{Path}/{id}", TestApp.Json(body));

        AssertRefused(answer, HttpStatusCode.BadRequest, reason);
        Assert.Equal(OneStorage(id, "Bank", archived: false), await ListAsync());
    }

    [Fact]
    public async Task Have_No_Route_When_The_Balance_Is_Set_By_Hand()
    {
        var id = await AddStorageAsync("Bank", 5000);

        var answer = await AsAlice.SendAsync("PUT", $"{Path}/{id}/balance", new { currency = "UAH", amountMinor = 1 });

        AssertRefused(answer, HttpStatusCode.NotFound, null);
        Assert.Equal(OneStorage(id, "Bank", archived: false), await ListAsync());
    }

    [Theory]
    [InlineData("PATCH")]
    [InlineData("DELETE")]
    public async Task Answer_404_When_The_Storage_Is_Of_Another_User(string method)
    {
        var id = await AddStorageAsync("Bank", 5000);
        object? body = method == "PATCH" ? new { name = "Taken" } : null;

        AssertRefused(await AsBob.SendAsync(method, $"{Path}/{id}", body), HttpStatusCode.NotFound, Missing);
        AssertRefused(await AsAlice.SendAsync(method, $"{Path}/{id + 1}", body), HttpStatusCode.NotFound, Missing);
        Assert.Equal(OneStorage(id, "Bank", archived: false), await ListAsync());
        Assert.Equal("[]", await ListAsync(AsBob));
    }

    [Theory]
    [InlineData("x")]
    [InlineData("0")]
    [InlineData("01")]
    [InlineData("-1")]
    [InlineData("1234567890123456")]
    public async Task Answer_400_When_The_Id_Is_None(string id)
    {
        var changed = await AsAlice.SendAsync("PATCH", $"{Path}/{id}", new { name = "Bank" });

        AssertRefused(changed, HttpStatusCode.BadRequest, "request_invalid");
        AssertRefused(await AsAlice.SendAsync("DELETE", $"{Path}/{id}"), HttpStatusCode.BadRequest, "request_invalid");
    }

    [Fact]
    public async Task Delete_The_Openings_When_The_Storage_Is_Deleted()
    {
        var id = await AddStorageAsync("Bank", 5000);

        Assert.Equal(HttpStatusCode.NoContent, (await AsAlice.SendAsync("DELETE", $"{Path}/{id}")).Status);

        Assert.Equal("[]", await ListAsync());
        var left = await Test.Database.QueryAsync("SELECT 1 FROM storage_openings", _ => 1);
        Assert.Empty(left);
    }

    [Fact]
    public async Task Answer_409_When_A_Record_Names_The_Storage()
    {
        var id = await AddStorageAsync("Bank", 5000);
        await SpendAsync(id, 1000);

        var answer = await AsAlice.SendAsync("DELETE", $"{Path}/{id}");

        AssertRefused(answer, HttpStatusCode.Conflict, "storage_in_use");
        Assert.Equal("UAH 4000 - user", await BalancesAsync());
        var records = await Test.Database.QueryAsync("SELECT 1 FROM records", _ => 1);
        Assert.Single(records);
    }

    [Fact]
    public async Task List_The_Storages_By_Name_When_There_Are_Many()
    {
        foreach (var name in new[] { "Wallet", "Bank", "Vault" })
        {
            await AddStorageAsync(name);
        }

        var answer = await AsAlice.SendAsync("GET", Path);

        var names = BodyOf(answer, HttpStatusCode.OK)
            .GetProperty("items")
            .EnumerateArray()
            .Select(item => item.GetProperty("name").GetString());
        Assert.Equal(["Bank", "Vault", "Wallet"], names);
    }

    private async Task ChangeAsync(long id, object change) =>
        Assert.Equal(HttpStatusCode.NoContent, (await AsAlice.SendAsync("PATCH", $"{Path}/{id}", change)).Status);

    private static string OneStorage(long id, string name, bool archived) =>
        $$"""[{"id":{{id}},"name":"{{name}}","kind":"bank_account","archived":{{(archived ? "true" : "false")}},"balances":[{"currency":"UAH","amountMinor":5000,"asOf":null,"fromBank":false}]}]""";
}
