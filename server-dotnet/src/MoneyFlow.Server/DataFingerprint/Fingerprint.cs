using System.Buffers;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.DataFingerprint;

/// <summary>Row counts and checksums of the data; they never hold a name, a note or an amount.</summary>
internal static class Fingerprint
{
    private static readonly string[] CountedTables =
    [
        "users",
        "currencies",
        "categories",
        "tags",
        "source_files",
        "source_cells",
        "records",
        "record_tags",
        "record_flags",
        "balances",
        "storages",
        "storage_openings",
        "moves",
        "sheet_totals",
        "unsettled_cells",
        "category_plans",
        "savings_goals",
        "text_translations",
        "user_emails",
    ];

    private static readonly JsonWriterOptions NodeText = new() { Encoder = ApiJson.Options.Encoder };

    /// <summary>Takes the fingerprint of one moment.</summary>
    /// <param name="database">The database.</param>
    /// <returns>The parts by name, in the order of the printed lines.</returns>
    public static Task<IReadOnlyDictionary<string, string>> TakeAsync(Database database) =>
        database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
            var absent = await AbsentTablesAsync(session);
            var parts = new OrderedDictionary<string, string>(StringComparer.Ordinal);
            foreach (var table in CountedTables)
            {
                parts[$"rows {table}"] = absent.Contains(table) ? "0" : await CountAsync(session, table);
            }

            foreach (var query in RecordParts.All.Concat(LedgerParts.All))
            {
                var isAbsent = query.AddedTable is { } table && absent.Contains(table);
                parts[query.Name] = await ChecksumAsync(session, isAbsent ? null : query.Sql);
            }

            return (IReadOnlyDictionary<string, string>)parts;
        });

    /// <summary>Names the parts that differ, one that only one side has included.</summary>
    /// <param name="before">The parts of the first side.</param>
    /// <param name="after">The parts of the second side.</param>
    /// <returns>The names, in the order of the first side.</returns>
    public static IReadOnlyList<string> Differing(
        IReadOnlyDictionary<string, string> before,
        IReadOnlyDictionary<string, string> after
    ) =>
        [
            .. before
                .Keys.Union(after.Keys)
                .Where(name => before.GetValueOrDefault(name) != after.GetValueOrDefault(name)),
        ];

    private static async Task<HashSet<string>> AbsentTablesAsync(ISqlSession session)
    {
        var absent = await session.QueryAsync(
            "SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(name) IS NULL",
            row => row.Text("name"),
            [CountedTables]
        );

        return absent.ToHashSet(StringComparer.Ordinal);
    }

    private static async Task<string> CountAsync(ISqlSession session, string table)
    {
        var counts = await session.QueryAsync($"SELECT count(*) AS n FROM {table}", row => row.Number("n"));

        return counts[0].ToString(CultureInfo.InvariantCulture);
    }

    /// <summary>The checksum is over one line of JSON for each row, the bytes that `JSON.stringify` gives.</summary>
    private static async Task<string> ChecksumAsync(ISqlSession session, string? sql)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var line = new ArrayBufferWriter<byte>();
        var rows = sql is null ? 0 : (await session.QueryAsync(sql, row =>
                {
                    AppendLine(line, row);
                    hash.AppendData(line.WrittenSpan);
                    line.ResetWrittenCount();

                    return true;
                })).Count;

        return string.Create(
            CultureInfo.InvariantCulture,
            $"{rows} {Convert.ToHexStringLower(hash.GetHashAndReset())}"
        );
    }

    private static void AppendLine(ArrayBufferWriter<byte> line, SqlRow row)
    {
        using (var writer = new Utf8JsonWriter(line, NodeText))
        {
            row.WriteTo(writer);
        }

        line.Write("\n"u8);
    }
}
