using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>A test of the record routes, with what it writes past them.</summary>
public abstract class RecordRoutesTest(TestDatabase test) : RecordsTest(test)
{
    /// <summary>A body of a change that names no category, no label and no mark.</summary>
    private protected const string Same = """{"category":null,"labels":[]}""";

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await Test.Database.ExecuteAsync("TRUNCATE source_files RESTART IDENTITY CASCADE");
    }

    private protected static JsonObject Marks(string changes = "{}") => With(Same, JsonNode.Parse(changes)!);

    private protected Task<TestAnswer> CreateAsync(string changes) => CreateAsync(JsonNode.Parse(changes)!);

    private protected Task<long> IdOfAsync(string changes) => IdOfAsync(JsonNode.Parse(changes)!);

    private protected Task<TestAnswer> ChangeAsync(long id, string marks = "{}") => PatchAsync(id, Marks(marks));

    private protected Task<TestAnswer> DeleteAsync(long id) => AsAlice.SendAsync("DELETE", $"/api/records/{id}");

    private protected async Task<IReadOnlyList<JsonElement>> ItemsAsync(string query = "", TestSession? session = null)
    {
        var answer = await (session ?? AsAlice).SendAsync("GET", $"/api/records{query}");

        return [.. BodyOf(answer, HttpStatusCode.OK).GetProperty("items").EnumerateArray()];
    }

    /// <summary>Adds a record of a sheet in the November period.</summary>
    private protected Task<long> ImportedAsync(long userId, string? category = null, params string[] labels) =>
        new RecordSeed("2026-11-16", 100, Category: category) { Imported = true, Labels = labels }.AddAsync(
            Test.Database,
            userId
        );

    private protected async Task<IReadOnlyList<T>> ColumnAsync<T>(
        string sql,
        Func<SqlRow, T> map,
        params object?[] values
    ) => await Test.Database.QueryAsync(sql, map, values);

    private protected static (string?, string?) Names(JsonElement record) =>
        (record.GetProperty("category").GetString(), record.GetProperty("categoryKind").GetString());

    private protected static string Labels(JsonElement record) =>
        string.Join(',', record.GetProperty("labels").EnumerateArray().Select(label => label.GetString()));

    private protected static (bool, bool) Flags(JsonElement record) =>
        (record.GetProperty("counted").GetBoolean(), record.GetProperty("cameBack").GetBoolean());
}
