using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>Creates, reads and changes the records of invented users.</summary>
public abstract class RecordsTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string Records = "/api/records";
    protected const string Saving = "savings:ZZ";

    private protected static readonly RecordSeed November = new("2026-11-16", 100);

    /// <summary>A spend of 2026-03-14 with the given fields added or put in place.</summary>
    private protected static JsonObject Valid(object? changes = null) =>
        With(
            """{"occurredOn":"2026-03-14","amountMinor":12345,"currency":"UAH","direction":"spend"}""",
            changes ?? new { }
        );

    /// <summary>The object of a JSON text with the given fields added or put in place.</summary>
    private protected static JsonObject With(string json, object changes)
    {
        var body = JsonNode.Parse(json)!.AsObject();
        foreach (var (name, value) in JsonSerializer.SerializeToNode(changes)!.AsObject())
        {
            body[name] = value?.DeepClone();
        }

        return body;
    }

    private protected Task<TestAnswer> CreateAsync(object? changes = null) =>
        AsAlice.SendAsync("POST", Records, Valid(changes));

    private protected async Task<long> IdOfAsync(object? changes = null) =>
        BodyOf(await CreateAsync(changes), HttpStatusCode.Created).GetProperty("id").GetInt64();

    private protected Task<TestAnswer> PatchAsync(long id, object changes) =>
        AsAlice.SendAsync("PATCH", $"{Records}/{id}", changes);

    private protected async Task<JsonElement> GetOneAsync(long id) =>
        BodyOf(await AsAlice.SendAsync("GET", $"{Records}/{id}"), HttpStatusCode.OK);

    private protected async Task<JsonElement> ReadAsync(string path) =>
        BodyOf(await AsAlice.SendAsync("GET", $"{Records}/{path}"), HttpStatusCode.OK);

    private protected async Task<JsonElement> PageAsync(string query = "", TestSession? who = null) =>
        BodyOf(await (who ?? AsAlice).SendAsync("GET", Records + query), HttpStatusCode.OK);

    private protected async Task<IReadOnlyList<long>> IdsOfAsync(string query, TestSession? who = null) =>
        [
            .. (await PageAsync(query, who))
                .GetProperty("items")
                .EnumerateArray()
                .Select(item => item.GetProperty("id").GetInt64()),
        ];

    /// <summary>The named fields of an answer as one JSON object, in the given order.</summary>
    private protected static string Pick(JsonElement body, params string[] names) =>
        $"{{{string.Join(',', names.Select(name => $"\"{name}\":{body.GetProperty(name).GetRawText()}"))}}}";

    private protected Task<long> StorageAsync(long userId, string name) =>
        InsertAsync(
            "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account') RETURNING id",
            userId,
            name
        );

    private protected async Task<string> SavingAsync(long userId, string name)
    {
        await Test.Database.ExecuteAsync("INSERT INTO categories (user_id, name) VALUES ($1, $2)", userId, name);

        return name;
    }

    private protected Task<long> ImportedAsync(string category, params string[] labels) =>
        (November with { Category = category, Imported = true, Labels = labels }).AddAsync(Test.Database, Alice.Id);

    private protected Task<long> InsertRowAsync(long userId, Row row) =>
        InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
            VALUES ($1, $2, $3::date, $3::date + 30, $4, $5, $6, $7) RETURNING id
            """,
            userId,
            row.Day,
            row.Period,
            row.Amount,
            row.Currency,
            row.Direction,
            row.Note
        );

    /// <summary>The two records of a move of 100 between two new accounts.</summary>
    private protected async Task<(long Out, long Into)> MoveLegsAsync(int round = 0)
    {
        var bank = await StorageAsync(Alice.Id, $"Bank {round}");
        var vault = await StorageAsync(Alice.Id, $"Vault {round}");
        var move = await InsertAsync("INSERT INTO moves (user_id) VALUES ($1) RETURNING id", Alice.Id);
        var legs = await Test.Database.QueryAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
            VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', -100, 'UAH', 'transfer', $2, $4),
                   ($1, '2026-03-01', '2026-03-01', '2026-03-01', 100, 'UAH', 'transfer', $3, $4)
            RETURNING id
            """,
            row => row.Number("id"),
            Alice.Id,
            bank,
            vault,
            move
        );

        return (legs[0], legs[1]);
    }

    /// <summary>The first balance of an account, or null when it has none.</summary>
    private protected async Task<long?> BalanceOfAsync(long storageId)
    {
        var body = BodyOf(await AsAlice.SendAsync("GET", "/api/storages"), HttpStatusCode.OK);
        var storage = body.GetProperty("items")
            .EnumerateArray()
            .Single(item => item.GetProperty("id").GetInt64() == storageId);
        var balances = storage.GetProperty("balances");

        return balances.GetArrayLength() == 0 ? null : balances[0].GetProperty("amountMinor").GetInt64();
    }

    /// <summary>A record written past the API, with a period of 31 days.</summary>
    private protected sealed record Row
    {
        public string? Day { get; init; }

        public string Period { get; init; } = "2026-11-16";

        public long Amount { get; init; } = 100;

        public string Currency { get; init; } = "UAH";

        public string Direction { get; init; } = "spend";

        public string? Note { get; init; }
    }
}
