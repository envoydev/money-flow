using System.Text.Json.Nodes;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>An invented extraction: two workbooks, three records, one balance. A test changes what it needs.</summary>
internal sealed class ExtractionFixture
{
    public const string FileA = "ZZ-2026/ZZ-march.xlsx";
    public const string FileB = "ZZ-2026/ZZ-april.xlsx";

    public List<JsonObject> Records { get; } =
    [
        ARecord(),
        ARecord(
            """
            {"id":"aaaaaaaaaaaaaaa2","date":null,"amount":"-3","label":null,"tags":[],
             "source":{"file":"ZZ-2026/ZZ-march.xlsx","sheet":"ZZ-sheet","range":"B3:D3"}}
            """
        ),
        ARecord(
            """
            {"id":"aaaaaaaaaaaaaaa3","date":"2026-04-02","amount":"1000","direction":"income","category":"ZZ-salary",
             "tags":["ZZ-daily","ZZ-work"],
             "source":{"file":"ZZ-2026/ZZ-april.xlsx","sheet":"ZZ-sheet","range":"B2:D2"}}
            """
        ),
    ];

    public List<JsonObject> Balances { get; } =
    [
        Object(
            """
            {"id":"bbbbbbbbbbbbbbb1","period_start":"2026-03-16","period_end":"2026-04-15","amount":"0.05",
             "currency":"USD","kind":"pot","label":"ZZ-pot",
             "source":{"file":"ZZ-2026/ZZ-march.xlsx","sheet":"ZZ-sheet","range":"F2:G2"}}
            """
        ),
    ];

    public List<JsonObject> Unknowns { get; } =
    [
        Object(
            """
            {"source":{"file":"ZZ-2026/ZZ-march.xlsx","sheet":"ZZ-sheet","range":"B3:D3"},
             "seen":"a negative amount in a spend block","unclear":"refund, correction or other reading",
             "record_id":"aaaaaaaaaaaaaaa2"}
            """
        ),
        Object(
            """
            {"source":{"file":"ZZ-2026/ZZ-april.xlsx","sheet":"ZZ-sheet","range":"B2:D2"},
             "seen":"an amount with more decimals than its number format shows","unclear":"which value was meant",
             "record_id":"aaaaaaaaaaaaaaa3"}
            """
        ),
        AnUnread("H9"),
    ];

    public List<JsonObject> Groups { get; } =
    [Object("""{"id":"L05","files":["ZZ-2026/ZZ-march.xlsx","ZZ-2026/ZZ-april.xlsx"]}""")];

    public List<JsonObject> Manifest { get; } =
    [
        new() { ["file"] = FileA, ["sha256"] = new string('a', 64) },
        new() { ["file"] = FileB, ["sha256"] = new string('b', 64) },
    ];

    public List<JsonObject> Reconciliation { get; } =
    [
        new()
        {
            ["file"] = FileA,
            ["status"] = "pass",
            ["failing"] = new JsonArray(),
            ["totals"] = new JsonArray(ATotal()),
        },
        new()
        {
            ["file"] = FileB,
            ["status"] = "fail",
            ["failing"] = new JsonArray("ZZ-sheet!D20"),
            ["totals"] = new JsonArray(
                ATotal("""{"cell":"D20","status":"fail","expected":"1005","difference":"-5"}"""),
                ATotal(
                    """
                    {"cell":"E20","status":"unverifiable","cached":null,"expected":null,"difference":null,
                     "reason":"ZZ-reason"}
                    """
                )
            ),
        },
    ];

    /// <summary>What `tools.bank.compare` wrote; null for no such file.</summary>
    public JsonObject? PaidFrom { get; set; }

    /// <summary>A record, with other fields where a test names them.</summary>
    public static JsonObject ARecord(string changes = "{}") =>
        With(
            """
            {"id":"aaaaaaaaaaaaaaa1","date":"2026-03-20","period_start":"2026-03-16","period_end":"2026-04-15",
             "amount":"12.5","currency":"UAH","direction":"spend","label":"ZZ-coffee","category":"ZZ-food",
             "tags":["ZZ-daily"],"source":{"file":"ZZ-2026/ZZ-march.xlsx","sheet":"ZZ-sheet","range":"B2:D2"}}
            """,
            changes
        );

    /// <summary>A total of a sheet, with other fields where a test names them.</summary>
    public static JsonObject ATotal(string changes = "{}") =>
        With(
            """
            {"sheet":"ZZ-sheet","cell":"B30","status":"pass","cached":"1000","expected":"1000","difference":"0",
             "left_out":0,"reason":""}
            """,
            changes
        );

    /// <summary>A cell of the second workbook that gave no record.</summary>
    public static JsonObject AnUnread(string range) =>
        new()
        {
            ["source"] = new JsonObject
            {
                ["file"] = FileB,
                ["sheet"] = "ZZ-sheet",
                ["range"] = range,
            },
            ["seen"] = "text in an amount cell",
            ["unclear"] = "not a number, so no record was made",
        };

    /// <summary>
    /// Says what paid each spend: the wallet by a guess, unless `paidBy` names an account and its basis.
    /// </summary>
    public JsonObject PayWith(params (string Id, string? Account, string? Basis)[] paidBy)
    {
        var records = Records
            .Where(record => (string?)record["direction"] == "spend")
            .Select(
                JsonNode? (record) =>
                {
                    var named = paidBy.Where(one => one.Id == (string?)record["id"]).ToList();
                    var (_, account, basis) = named.Count > 0 ? named[0] : ("", "cash", "guess");

                    return new JsonObject
                    {
                        ["id"] = record["id"]!.DeepClone(),
                        ["day"] = record["date"]?.DeepClone(),
                        ["amount"] = record["amount"]!.DeepClone(),
                        ["note"] = record["label"]?.DeepClone(),
                        ["account"] = account,
                        ["basis"] = basis,
                    };
                }
            );
        PaidFrom = new JsonObject
        {
            ["accounts"] = new JsonArray(
                AnAccount("zz-card-980", "ZZ-Card", "bank_account"),
                AnAccount("cash", "ZZ-Wallet", "wallet")
            ),
            ["records"] = new JsonArray([.. records]),
            ["bankRows"] = new JsonArray(),
        };

        return PaidFrom;
    }

    /// <summary>An open account with no balance.</summary>
    public static JsonObject AnAccount(string key, string name, string kind) =>
        new()
        {
            ["key"] = key,
            ["name"] = name,
            ["kind"] = kind,
            ["closed"] = false,
            ["balance"] = null,
        };

    /// <summary>Writes the files in a new folder, without the ones that a test leaves out.</summary>
    public async Task<string> WriteAsync(params string[] omit)
    {
        var folder = Directory.CreateTempSubdirectory("sheets-import-").FullName;
        Directory.CreateDirectory(Path.Combine(folder, "inventory"));
        var files = new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["records.jsonl"] = Lines(Records),
            ["balances.jsonl"] = Lines(Balances),
            ["unknowns.jsonl"] = Lines(Unknowns),
            ["layouts.json"] = Listed("groups", Groups),
            ["inventory/manifest.json"] = Listed("files", Manifest),
            ["reconciliation.json"] = Listed("files", Reconciliation),
            ["paid-from.json"] = PaidFrom?.ToJsonString(),
        };
        foreach (var (name, text) in files.Where(file => file.Value is not null && !omit.Contains(file.Key)))
        {
            await File.WriteAllTextAsync(Path.Combine(folder, name), text, TestContext.Current.CancellationToken);
        }

        return folder;
    }

    /// <summary>Reads a JSON object of a test.</summary>
    public static JsonObject Object(string json) => JsonNode.Parse(json)!.AsObject();

    /// <summary>Puts other fields on an object.</summary>
    public static JsonObject Change(JsonObject target, string changes)
    {
        foreach (var (name, value) in Object(changes))
        {
            target[name] = value?.DeepClone();
        }

        return target;
    }

    private static JsonObject With(string json, string changes) => Change(Object(json), changes);

    private static string Lines(IEnumerable<JsonObject> rows) =>
        string.Concat(rows.Select(row => $"{row.ToJsonString()}\n"));

    private static string Listed(string name, IEnumerable<JsonObject> rows) =>
        new JsonObject { [name] = new JsonArray([.. rows.Select(JsonNode? (row) => row.DeepClone())]) }.ToJsonString();
}
