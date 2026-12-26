namespace MoneyFlow.Server.SheetsImport;

/// <summary>Reads what `tools.sheets` and `tools.bank` wrote about the workbooks.</summary>
internal static class ExtractionReader
{
    private const string Manifest = "inventory/manifest.json";
    private const string Reconciliation = "reconciliation.json";

    private static readonly IReadOnlyCollection<string> Statuses = ["pass", "fail", "unverifiable"];

    /// <summary>Reads a whole extraction.</summary>
    /// <param name="path">Its folder.</param>
    /// <returns>The extraction.</returns>
    /// <exception cref="ExtractionError">A file is missing, or something in it is wrong.</exception>
    public static async Task<Extraction> ReadAsync(string path)
    {
        var folder = new ExtractionFolder(path);
        var records = (await folder.ReadLinesAsync("records.jsonl")).Select(ExtractionRows.ToRecord).ToList();
        if (records.Count == 0)
        {
            throw new ExtractionError("records.jsonl has no rows - run -m tools.sheets.extract first");
        }

        var balances = (await folder.ReadLinesAsync("balances.jsonl")).Select(ExtractionRows.ToBalance).ToList();
        var (flags, skipped) = await ReadUnknownsAsync(folder, records);
        var files = await ReadFilesAsync(folder, records, balances);
        var checks = (await folder.ReadAsync(Reconciliation, "reconcile"))
            .List("files")
            .Select((item, index) => new ExtractionFields($"{Reconciliation} file {index + 1}", item))
            .ToList();
        var mismatches = checks
            .Where(check => check.Text("status") == "fail")
            .Select(check => new TotalMismatch(check.Text("file"), check.Texts("failing")))
            .ToList();
        var totals = checks.SelectMany(ToTotals).ToList();
        var paidFrom = await PaidFromFile.FindAsync(folder, records);

        return new Extraction(records, balances, flags, skipped, files, mismatches, totals, paidFrom);
    }

    /// <summary>A doubt about a record is a flag of it; a doubt with no record is a cell that was skipped.</summary>
    private static async Task<(IReadOnlyList<RecordFlag> Flags, IReadOnlyList<SkippedCell> Skipped)> ReadUnknownsAsync(
        ExtractionFolder folder,
        List<ExtractedRecord> records
    )
    {
        var ids = records.Select(record => record.Id).ToHashSet(StringComparer.Ordinal);
        var flags = new List<RecordFlag>();
        var skipped = new OrderedDictionary<(string File, string Sheet, string Range), SkippedCell>();
        foreach (var (index, item) in (await folder.ReadLinesAsync("unknowns.jsonl")).Index())
        {
            var where = $"unknowns.jsonl line {index + 1}";
            var row = new ExtractionFields(where, item);
            var (place, seen) = (ExtractionRows.SourceOf(row), row.Text("seen"));
            if (row.OptionalText("record_id") is not { } recordId)
            {
                var cell = new SkippedCell(place.File, place.Sheet, place.Range, seen, row.Text("unclear"));
                var key = (cell.File, cell.Sheet, cell.Range);
                skipped[key] = skipped.TryGetValue(key, out var earlier) ? Join(earlier, cell) : cell;
            }
            else if (ids.Contains(recordId))
            {
                flags.Add(new RecordFlag(recordId, seen));
            }
            else
            {
                throw new ExtractionError($"{where}: record {recordId} is not in records.jsonl");
            }
        }

        return (flags, [.. skipped.Values]);
    }

    private static SkippedCell Join(SkippedCell one, SkippedCell two) =>
        one with
        {
            Seen = $"{one.Seen}; {two.Seen}",
            Question = $"{one.Question}; {two.Question}",
        };

    private static async Task<IReadOnlyList<SourceFile>> ReadFilesAsync(
        ExtractionFolder folder,
        List<ExtractedRecord> records,
        List<ExtractedBalance> balances
    )
    {
        var groups = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (index, item) in (await folder.ReadAsync("layouts.json", "layouts")).List("groups").Index())
        {
            var group = new ExtractionFields($"layouts.json group {index + 1}", item);
            var id = group.Matching("id", IsLayoutGroup);
            foreach (var file in group.Texts("files"))
            {
                groups[file] = id;
            }
        }

        var checksums = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (index, item) in (await folder.ReadAsync(Manifest, "inventory")).List("files").Index())
        {
            var entry = new ExtractionFields($"{Manifest} file {index + 1}", item);
            checksums[entry.Text("file")] = entry.Text("sha256");
        }

        return
        [
            .. records
                .Select(record => record.Source.File)
                .Concat(balances.Select(balance => balance.Source.File))
                .Distinct(StringComparer.Ordinal)
                .Select((file, index) => ToFile(file, $"source file {index + 1}", (groups, checksums))),
        ];
    }

    private static SourceFile ToFile(
        string path,
        string where,
        (Dictionary<string, string> Groups, Dictionary<string, string> Checksums) known
    )
    {
        if (!known.Groups.TryGetValue(path, out var group))
        {
            throw new ExtractionError($"{where}: in no layout group of layouts.json");
        }

        return known.Checksums.TryGetValue(path, out var sha256)
            ? new SourceFile(path, sha256, group)
            : throw new ExtractionError($"{where}: not in {Manifest}");
    }

    private static IEnumerable<SheetTotal> ToTotals(ExtractionFields check, int index)
    {
        var where = $"{Reconciliation} file {index + 1}";
        if (!check.Has("totals"))
        {
            throw new ExtractionError($"{where}: no totals - run -m tools.sheets.reconcile again");
        }

        var file = check.Text("file");

        return check
            .List("totals")
            .Select((item, at) => ToTotal(file, new ExtractionFields($"{where} total {at + 1}", item)));
    }

    private static SheetTotal ToTotal(string file, ExtractionFields total) =>
        new(
            file,
            total.Text("sheet"),
            total.Text("cell"),
            total.OneOf("status", Statuses),
            total.NullableText("cached"),
            total.NullableText("expected"),
            total.NullableText("difference"),
            total.OptionalCount("left_out"),
            total.Text("reason")
        );

    private static bool IsLayoutGroup(string id) =>
        id.Length == 3 && id[0] == 'L' && char.IsAsciiDigit(id[1]) && char.IsAsciiDigit(id[2]);
}
