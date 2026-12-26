using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Savings;

public sealed class SavingsCreateTests(TestDatabase test) : SavingsTest(test)
{
    [Fact]
    public async Task Answer_The_Same_Saving_When_It_Is_Added_In_Another_Case()
    {
        var first = await CreateAsync(new { name = " ZZ-Car " });
        var again = await CreateAsync(new { name = "zz-car" });

        Assert.Equal(
            (HttpStatusCode.Created, """{"category":"savings:ZZ-Car","created":true}"""),
            (first.Status, first.Text)
        );
        Assert.Equal(
            (HttpStatusCode.OK, """{"category":"savings:ZZ-Car","created":false}"""),
            (again.Status, again.Text)
        );
        Assert.Equal(
            """
            {"items":[{"category":"savings:ZZ-Car","kind":"savings","currency":null,"savedMinor":0,"depositsMinor":0,"withdrawalsMinor":0,"goal":null}]}
            """,
            await ReadAsync()
        );
    }

    [Fact]
    public async Task Store_The_Ukrainian_Name_When_It_Is_Typed()
    {
        var answer = await CreateAsync(new { name = "ZZ-Car", nameUk = " ЗЗ-Авто " });

        Assert.Equal(HttpStatusCode.Created, answer.Status);
        Assert.Equal([("savings:ZZ-Car", "ЗЗ-Авто")], await StoredAsync());
    }

    [Theory]
    [InlineData("  ", null, "name_blank", null)]
    [InlineData("-", null, "category_reserved", null)]
    [InlineData("53", null, "name_too_long", 52)]
    [InlineData("ZZ-Car", 61, "name_too_long", 60)]
    public async Task Make_No_Saving_When_A_Name_Breaks_A_Rule(string name, int? ukrainian, string reason, int? max)
    {
        var typed = int.TryParse(name, out var length) && length > 0 ? new string('x', length) : name;
        var nameUk = ukrainian is { } letters ? new string('ї', letters) : null;

        var answer = await CreateAsync(new { name = typed, nameUk });

        AssertRefused(answer, HttpStatusCode.BadRequest, reason);
        Assert.Equal(max is not null, answer.Text.Contains($"\"params\":{{\"max\":{max}}}", StringComparison.Ordinal));
        Assert.Empty(await StoredAsync());
    }

    [Fact]
    public async Task Take_A_Name_When_It_Is_As_Long_As_A_Category_Can_Be()
    {
        var answer = await CreateAsync(new { name = new string('x', 52) });

        Assert.Equal(HttpStatusCode.Created, answer.Status);
        Assert.Equal(60, answer.Json.GetProperty("category").GetString()?.Length);
    }

    private Task<TestAnswer> CreateAsync(object body) => AsAlice.SendAsync("POST", "/api/savings", body);

    private Task<IReadOnlyList<(string, string?)>> StoredAsync() =>
        Test.Database.QueryAsync("SELECT name, name_uk FROM categories", row =>
            (row.Text("name"), row.TextOrNull("name_uk"))
        );
}
