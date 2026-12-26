using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Names;

public sealed class NameChangeTests(TestDatabase test) : NameTest(test)
{
    private const string Icon = "icon";

    [Theory]
    [InlineData(Categories)]
    [InlineData(Labels)]
    public async Task Store_The_Ukrainian_Name_Trimmed_When_It_Comes_With_A_New_Name(string kind)
    {
        var added = await AddAsync(kind, new { name = "ZZ-Car", nameUk = " ЗЗ-Авто " });
        var again = await AddAsync(kind, new { name = "zz-car", nameUk = "ЗЗ-Інше" });

        Assert.Equal("""{"name":"ZZ-Car","created":true}""", added.Text);
        Assert.Equal("""{"name":"ZZ-Car","created":false}""", again.Text);
        Assert.Equal("ZZ-Car=ЗЗ-Авто", await StoredAsync(kind));
    }

    [Theory]
    [InlineData("")]
    [InlineData("  ")]
    [InlineData(null)]
    public async Task Store_No_Ukrainian_Name_When_It_Is_Blank(string? nameUk)
    {
        foreach (var kind in new[] { Categories, Labels })
        {
            Assert.Equal(HttpStatusCode.Created, (await AddAsync(kind, new { name = "ZZ-Car", nameUk })).Status);
            Assert.Equal("ZZ-Car=", await StoredAsync(kind));
        }
    }

    [Theory]
    [InlineData(Categories, """{"name":"ZZ-Car","icon":null,"nameUk":"ЗЗ-Авто"}""")]
    [InlineData(Labels, """{"name":"ZZ-Car","nameUk":"ЗЗ-Авто"}""")]
    public async Task Change_And_Clear_The_Ukrainian_Name_When_The_Spelling_Differs(string kind, string changed)
    {
        await AddAsync(kind, new { name = "ZZ-Car" });

        var set = await ChangeAsync(kind, new { name = "zz-car", nameUk = " ЗЗ-Авто " });
        Assert.Equal((HttpStatusCode.OK, changed), (set.Status, set.Text));
        Assert.Equal("ZZ-Car=ЗЗ-Авто", await StoredAsync(kind));

        var cleared = await ChangeAsync(kind, new { name = "ZZ-Car", nameUk = " " });
        Assert.Equal(changed.Replace("\"ЗЗ-Авто\"", "null", StringComparison.Ordinal), cleared.Text);
        Assert.Equal("ZZ-Car=", await StoredAsync(kind));
    }

    [Theory]
    [InlineData(Categories)]
    [InlineData(Labels)]
    public async Task Refuse_A_Ukrainian_Name_When_It_Has_61_Characters(string kind)
    {
        var nameUk = new string('ї', 61);
        var added = await AddAsync(kind, new { name = "ZZ-Car", nameUk });
        await AddAsync(kind, new { name = "ZZ-Bus" });
        var changed = await ChangeAsync(kind, new { name = "ZZ-Bus", nameUk });

        foreach (var answer in new[] { added, changed })
        {
            AssertRefused(answer, HttpStatusCode.BadRequest, "name_too_long");
            Assert.Contains("\"params\":{\"max\":60}", answer.Text, StringComparison.Ordinal);
        }

        Assert.Equal("ZZ-Bus=", await StoredAsync(kind));
    }

    [Theory]
    [InlineData(Categories, "category_missing")]
    [InlineData(Labels, "label_missing")]
    public async Task Answer_404_When_The_Name_Is_Of_Another_User(string kind, string reason)
    {
        await AddAsync(kind, new { name = "ZZ-Car" }, AsBob);

        AssertRefused(
            await ChangeAsync(kind, new { name = "ZZ-Car", nameUk = "ЗЗ-Авто" }),
            HttpStatusCode.NotFound,
            reason
        );
        Assert.Equal("ZZ-Car=", await StoredAsync(kind));
    }

    [Theory]
    [InlineData(Categories)]
    [InlineData(Labels)]
    public async Task Refuse_A_Change_When_It_Names_Nothing_To_Change(string kind)
    {
        await AddAsync(kind, new { name = "ZZ-Car" });

        AssertRefused(await ChangeAsync(kind, new { name = "ZZ-Car" }), HttpStatusCode.BadRequest, "request_invalid");
    }

    [Fact]
    public async Task Set_And_Clear_The_Icon_When_The_Spelling_Differs()
    {
        await AddAsync(Categories, new { name = "ZZ-Car" });

        var set = await ChangeAsync(Categories, new { name = "zz-car", icon = "car-side" });
        Assert.Equal("""{"name":"ZZ-Car","icon":"car-side","nameUk":null}""", set.Text);
        Assert.Equal("ZZ-Car=car-side", await StoredAsync(Categories, Icon));

        var cleared = await ChangeAsync(Categories, new { name = "ZZ-Car", icon = (string?)null });
        Assert.Equal("""{"name":"ZZ-Car","icon":null,"nameUk":null}""", cleared.Text);
        Assert.Equal("ZZ-Car=", await StoredAsync(Categories, Icon));
        Assert.Equal(2, App.Log.Events("category icon changed").Count);
    }

    [Theory]
    [InlineData("\"Car\"")]
    [InlineData("\"<svg>\"")]
    [InlineData("\"\"")]
    [InlineData("\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"")]
    [InlineData("7")]
    public async Task Refuse_An_Icon_When_It_Is_No_Key(string icon)
    {
        await AddAsync(Categories, new { name = "ZZ-Car" });

        AssertRefused(
            await ChangeAsync(Categories, TestApp.Json($$"""{"name":"ZZ-Car","icon":{{icon}}}""")),
            HttpStatusCode.BadRequest,
            "request_invalid"
        );
        Assert.Equal("ZZ-Car=", await StoredAsync(Categories, Icon));
    }

    [Fact]
    public async Task Keep_A_Field_When_The_Change_Does_Not_Name_It()
    {
        await AddAsync(Categories, new { name = "ZZ-Car", nameUk = "ЗЗ-Авто" });

        var icon = await ChangeAsync(Categories, new { name = "ZZ-Car", icon = "car-side" });
        var name = await ChangeAsync(Categories, new { name = "ZZ-Car", nameUk = (string?)null });

        Assert.Equal("""{"name":"ZZ-Car","icon":"car-side","nameUk":"ЗЗ-Авто"}""", icon.Text);
        Assert.Equal("""{"name":"ZZ-Car","icon":"car-side","nameUk":null}""", name.Text);
    }

    [Fact]
    public async Task Change_A_Sheet_Category_When_It_Is_Not_Stored_Yet()
    {
        var answer = await ChangeAsync(Categories, new { name = "daily", nameUk = "ЗЗ-Щодня" });

        Assert.Equal("""{"name":"daily","icon":null,"nameUk":"ЗЗ-Щодня"}""", answer.Text);
        Assert.Equal("daily=ЗЗ-Щодня", await StoredAsync(Categories));
    }
}
