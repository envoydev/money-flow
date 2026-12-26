using System.Net;
using System.Text.RegularExpressions;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

public sealed class RecordCreateTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Fact]
    public async Task List_The_Record_When_It_Was_Created()
    {
        var answer = await CreateAsync("""{"note":"ZZ-groceries"}""");

        var created = BodyOf(answer, HttpStatusCode.Created);
        var time = created.GetProperty("createdAt").GetString()!;
        Assert.Matches(new Regex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$"), time);
        Assert.Equal(
            $$"""{"id":{{created.GetProperty("id").GetInt64()}},"occurredOn":"2026-03-14","periodStart":"2026-02-16","periodEnd":"2026-03-15","amountMinor":12345,"currency":"UAH","direction":"spend","note":"ZZ-groceries","storageId":null,"storageGuessed":false,"moveId":null,"saving":null,"unsettledCellId":null,"fromSheet":false,"category":null,"categoryKind":null,"labels":[],"counted":true,"cameBack":false,"createdAt":"{{time}}"}""",
            answer.Text
        );
        Assert.Equal(answer.Text, Assert.Single(await ItemsAsync()).GetRawText());
    }

    [Fact]
    public async Task Keep_A_Negative_Amount_When_It_Is_Sent()
    {
        var created = BodyOf(await CreateAsync("""{"amountMinor":-1230}"""), HttpStatusCode.Created);

        Assert.Equal(-1230, created.GetProperty("amountMinor").GetInt64());
    }

    [Theory]
    [InlineData("  ZZ-rent  ", "ZZ-rent")]
    [InlineData("   ", null)]
    public async Task Trim_The_Note_When_It_Has_Outer_Spaces(string typed, string? stored)
    {
        var created = BodyOf(await CreateAsync($$"""{"note":"{{typed}}"}"""), HttpStatusCode.Created);

        Assert.Equal(stored, created.GetProperty("note").GetString());
    }

    [Theory]
    [InlineData("""{"amountMinor":"12"}""", "request_invalid")]
    [InlineData("""{"amountMinor":0}""", "request_invalid")]
    [InlineData("""{"amountMinor":1000000000000000}""", "request_invalid")]
    [InlineData("""{"occurredOn":"2026-02-30"}""", "not_a_day")]
    [InlineData("""{"occurredOn":"0000-01-01"}""", "not_a_day")]
    [InlineData("""{"currency":"GBP"}""", "currency_unknown")]
    [InlineData("""{"direction":"gift"}""", "request_invalid")]
    [InlineData("""{"userId":2}""", "request_invalid")]
    public async Task Refuse_The_Record_When_A_Field_Breaks_A_Rule(string changes, string reason)
    {
        var answer = await CreateAsync(changes);

        AssertRefused(answer, HttpStatusCode.BadRequest, reason);
        Assert.Equal("validation_failed", answer.Code);
    }

    [Fact]
    public async Task Refuse_The_Record_When_The_Note_Has_201_Characters()
    {
        var answer = await CreateAsync($$"""{"note":"{{new string('x', 201)}}"}""");

        AssertRefused(answer, HttpStatusCode.BadRequest, "note_too_long");
        Assert.Equal("""{"max":200}""", answer.Json.GetProperty("error").GetProperty("params").GetRawText());
    }

    [Fact]
    public async Task Accept_The_Day_When_It_Is_29_February_Of_A_Leap_Year() =>
        Assert.Equal(HttpStatusCode.Created, (await CreateAsync("""{"occurredOn":"2028-02-29"}""")).Status);

    [Fact]
    public async Task Refuse_The_Record_When_The_Xsrf_Header_Is_Missing()
    {
        var answer = await App.SendAsync("POST", "/api/records", Valid(), AsAlice.Cookies);

        Assert.Equal(HttpStatusCode.Forbidden, answer.Status);
    }

    [Fact]
    public async Task Refuse_The_Record_When_There_Is_No_Session() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await App.SendAsync("POST", "/api/records", Valid())).Status);

    [Fact]
    public async Task Answer_The_Storage_And_No_Move_When_A_Record_Names_A_Storage()
    {
        var bank = await StorageAsync(Alice.Id, "ZZ-bank");

        var created = BodyOf(await CreateAsync($$"""{"storageId":{{bank}}}"""), HttpStatusCode.Created);

        Assert.Equal(bank, created.GetProperty("storageId").GetInt64());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, created.GetProperty("moveId").ValueKind);
        Assert.Equal(bank, Assert.Single(await ItemsAsync()).GetProperty("storageId").GetInt64());
    }

    [Theory]
    [InlineData("planned")]
    [InlineData("carry_over")]
    [InlineData("transfer")]
    public async Task Refuse_A_Storage_When_The_Direction_Cannot_Name_One(string direction)
    {
        var bank = await StorageAsync(Alice.Id, "ZZ-bank");

        var answer = await CreateAsync($$"""{"direction":"{{direction}}","storageId":{{bank}}}""");

        AssertRefused(answer, HttpStatusCode.BadRequest, "storage_needs_direction");
    }

    [Fact]
    public async Task Call_The_Storage_Unknown_When_It_Is_Of_Another_User()
    {
        var bank = await StorageAsync(Bob.Id, "ZZ-bank");

        var answer = await CreateAsync($$"""{"storageId":{{bank}}}""");

        AssertRefused(answer, HttpStatusCode.BadRequest, "storage_unknown");
        Assert.Equal("Unknown storage.", answer.Json.GetProperty("error").GetProperty("message").GetString());
    }

    [Fact]
    public async Task Name_The_Currency_When_It_Is_Unknown()
    {
        var answer = await CreateAsync("""{"currency":"GBP"}""");

        Assert.Equal("Unknown currency.", answer.Json.GetProperty("error").GetProperty("message").GetString());
    }

    [Fact]
    public async Task Cut_The_Microseconds_When_The_Time_Of_Creation_Has_Them()
    {
        var id = await IdOfAsync();
        await Test.Database.ExecuteAsync("UPDATE records SET created_at = '2026-01-02 03:04:05.120999+00'");

        Assert.Equal("2026-01-02T03:04:05.120Z", (await GetOneAsync(id)).GetProperty("createdAt").GetString());
    }

    [Fact]
    public async Task Store_The_Replacement_Character_When_A_Note_Has_A_Lone_Surrogate()
    {
        var body = Valid().ToJsonString()[..^1] + ",\"note\":\"ZZ-\\ud800x\"}";

        var answer = await AsAlice.SendAsync("POST", "/api/records", TestApp.Json(body));

        Assert.Equal("ZZ-\uFFFDx", BodyOf(answer, HttpStatusCode.Created).GetProperty("note").GetString());
    }

    [Fact]
    public async Task Log_Out_After_Adding_Listing_And_Deleting_A_Record()
    {
        var id = await IdOfAsync("""{"occurredOn":"2026-06-01","amountMinor":500,"direction":"income"}""");

        Assert.Single(await ItemsAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await DeleteAsync(id)).Status);
        Assert.Equal(HttpStatusCode.NoContent, (await AsAlice.SendAsync("POST", "/api/auth/logout")).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await AsAlice.SendAsync("GET", "/api/records")).Status);
    }
}
