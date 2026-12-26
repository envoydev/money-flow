using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

public sealed class RecordClassifyTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Fact]
    public async Task Take_The_Imported_Period_When_It_Holds_The_Day_Of_A_New_Record()
    {
        await ImportedAsync(Alice.Id);

        Assert.Equal(("2026-11-16", "2026-12-15"), await PeriodOfAsync("2026-12-07"));
    }

    [Fact]
    public async Task Compute_A_Period_From_The_16th_When_No_Sheet_Holds_The_Day() =>
        Assert.Equal(("2026-12-16", "2027-01-15"), await PeriodOfAsync("2026-12-16"));

    [Fact]
    public async Task Keep_The_Category_And_The_Labels_When_A_Record_Is_Added()
    {
        var created = BodyOf(
            await CreateAsync("""{"category":"ZZ-daily","labels":["ZZ-food","ZZ-bread"]}"""),
            HttpStatusCode.Created
        );

        Assert.Equal("ZZ-daily", created.GetProperty("category").GetString());
        Assert.Equal("ZZ-bread,ZZ-food", Labels(created));
    }

    [Theory]
    [InlineData("daily", "sheet")]
    [InlineData("pot:ZZ-cafe", "pot")]
    [InlineData("savings:ZZ-car", "savings")]
    [InlineData("ZZ-custom", "custom")]
    [InlineData(null, null)]
    public async Task Send_The_Kind_With_The_Category(string? category, string? kind)
    {
        var json = category is null ? "null" : $"\"{category}\"";

        var created = BodyOf(await CreateAsync($$"""{"category":{{json}}}"""), HttpStatusCode.Created);

        Assert.Equal((category, kind), Names(created));
        Assert.Equal((category, kind), Names(await GetOneAsync(created.GetProperty("id").GetInt64())));
    }

    [Fact]
    public async Task Leave_Out_The_Mark_That_The_Import_Put_On_A_Sheet_Category()
    {
        var id = await ImportedAsync(Alice.Id, "daily", "daily", "ZZ-food");

        var record = await GetOneAsync(id);

        Assert.Equal(("daily", "ZZ-food"), (record.GetProperty("category").GetString(), Labels(record)));
    }

    [Fact]
    public async Task Change_The_Category_And_Every_Label_Of_An_Imported_Record()
    {
        var id = await ImportedAsync(Alice.Id, "ZZ-daily", "ZZ-daily", "ZZ-food");

        var answer = await ChangeAsync(id, """{"category":"ZZ-mandatory","labels":["ZZ-rent"]}""");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        var record = await GetOneAsync(id);
        Assert.Equal(("ZZ-mandatory", "ZZ-rent"), (record.GetProperty("category").GetString(), Labels(record)));
        Assert.Equal(["ZZ-rent"], await TagsAsync(id));
        Assert.True(
            Assert.Single(
                await ColumnAsync(
                    "SELECT user_classified_at IS NOT NULL AS marked FROM records WHERE id = $1",
                    row => row.Flag("marked"),
                    id
                )
            )
        );
    }

    [Fact]
    public async Task Store_A_Label_Once_When_Its_Spaces_Differ()
    {
        var id = await IdOfAsync();

        await ChangeAsync(id, """{"labels":["ZZ-food"," ZZ-food","ZZ-food "]}""");

        Assert.Equal("ZZ-food", Labels(await GetOneAsync(id)));
    }

    [Theory]
    [InlineData("""{"category":"-","labels":[]}""", "category_reserved")]
    [InlineData("""{"category":null,"labels":["  "]}""", "name_blank")]
    [InlineData("""{"category":null}""", "request_invalid")]
    [InlineData("""{"category":null,"labels":[],"currency":"USD"}""", "request_invalid")]
    public async Task Refuse_The_Change_When_A_Name_Or_A_Field_Breaks_A_Rule(string body, string reason) =>
        await AssertChangeRefusedAsync(body, reason);

    [Fact]
    public async Task Refuse_The_Change_When_A_Label_Has_61_Characters() =>
        await AssertChangeRefusedAsync($$"""{"category":null,"labels":["{{new string('x', 61)}}"]}""", "name_too_long");

    [Fact]
    public async Task Refuse_The_Change_When_It_Has_21_Labels() =>
        await AssertChangeRefusedAsync(
            $$"""{"category":null,"labels":[{{string.Join(',', Enumerable.Range(0, 21).Select(i => $"\"ZZ-{i}\""))}}]}""",
            "too_many_labels"
        );

    [Fact]
    public async Task Store_A_Label_Once_When_It_Has_Two_Spellings()
    {
        var id = await IdOfAsync();

        var answer = await ChangeAsync(id, """{"labels":["ZZ-x","zz-X"]}""");

        Assert.Equal("ZZ-x", Labels(BodyOf(answer, HttpStatusCode.OK)));
        Assert.Single(await ColumnAsync("SELECT id FROM tags WHERE user_id = $1", row => row.Number("id"), Alice.Id));
    }

    [Fact]
    public async Task Hide_Only_The_Mark_Of_The_Import_When_A_Label_Is_Named_As_The_Category()
    {
        var own = await ImportedAsync(Alice.Id, "ZZ-Car", "ZZ-Car");
        var pot = await ImportedAsync(Alice.Id, "pot:ZZ-Cafe", "pot", "ZZ-Cafe");
        var income = await ImportedAsync(Alice.Id, "income", "Income");
        var daily = await ImportedAsync(Alice.Id, "daily", "daily", "subscriptions");
        var elsewhere = await ImportedAsync(Alice.Id, "daily", "ZZ-Car");

        Assert.Equal("ZZ-Car", Labels(await GetOneAsync(own)));
        Assert.Equal("ZZ-Cafe", Labels(await GetOneAsync(pot)));
        Assert.Equal("Income", Labels(await GetOneAsync(income)));
        Assert.Equal("subscriptions", Labels(await GetOneAsync(daily)));
        Assert.Equal("ZZ-Car", Labels(await GetOneAsync(elsewhere)));
    }

    [Fact]
    public async Task Hide_The_Flags_That_The_Import_Adds()
    {
        var id = await ImportedAsync(Alice.Id, "pot", "pot", "ZZ-food");

        Assert.Equal("ZZ-food", Labels(await GetOneAsync(id)));
    }

    [Fact]
    public async Task Keep_The_Hidden_Tags_When_The_Labels_Change()
    {
        var id = await ImportedAsync(Alice.Id, "daily", "daily", "pot", "ZZ-food");

        var answer = BodyOf(await ChangeAsync(id, """{"category":"Daily","labels":["ZZ-rent"]}"""), HttpStatusCode.OK);

        Assert.Equal(("daily", "ZZ-rent"), (answer.GetProperty("category").GetString(), Labels(answer)));
        Assert.Equal(["ZZ-rent", "daily", "pot"], (await TagsAsync(id)).Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task Answer_404_When_The_Record_To_Read_Or_Change_Is_Of_Another_User()
    {
        var id = await ImportedAsync(Bob.Id, "ZZ-daily");

        AssertRefused(await AsAlice.SendAsync("GET", $"/api/records/{id}"), HttpStatusCode.NotFound, "record_missing");
        AssertRefused(await ChangeAsync(id), HttpStatusCode.NotFound, "record_missing");
    }

    [Fact]
    public async Task Refuse_The_Change_When_The_Xsrf_Header_Is_Missing()
    {
        var id = await IdOfAsync();

        var answer = await App.SendAsync("PATCH", $"/api/records/{id}", Marks(), AsAlice.Cookies);

        Assert.Equal(HttpStatusCode.Forbidden, answer.Status);
    }

    private async Task<(string?, string?)> PeriodOfAsync(string day)
    {
        var created = BodyOf(await CreateAsync($$"""{"occurredOn":"{{day}}"}"""), HttpStatusCode.Created);

        return (created.GetProperty("periodStart").GetString(), created.GetProperty("periodEnd").GetString());
    }

    private Task<IReadOnlyList<string>> TagsAsync(long id) =>
        ColumnAsync(
            "SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id WHERE rt.record_id = $1",
            row => row.Text("name"),
            id
        );

    private async Task AssertChangeRefusedAsync(string body, string reason)
    {
        var id = await IdOfAsync();

        var answer = await PatchAsync(id, TestApp.Json(body));

        AssertRefused(answer, HttpStatusCode.BadRequest, reason);
        Assert.Equal("validation_failed", answer.Code);
    }
}
