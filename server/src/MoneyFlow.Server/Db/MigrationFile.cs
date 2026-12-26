using System.Globalization;
using System.Text.RegularExpressions;

namespace MoneyFlow.Server.Db;

/// <summary>One numbered schema change and the file that takes it back.</summary>
/// <param name="Version">Its number.</param>
/// <param name="UpFile">The path of the SQL that applies it.</param>
/// <param name="DownFile">The path of the SQL that reverts it.</param>
internal sealed partial record MigrationFile(int Version, string UpFile, string DownFile)
{
    private const string UpSuffix = ".up.sql";
    private const string DownSuffix = ".down.sql";

    /// <summary>Lists the migrations of a folder.</summary>
    /// <param name="folder">The folder.</param>
    /// <returns>The migrations, the lowest number first.</returns>
    /// <exception cref="InvalidOperationException">A migration has no down file.</exception>
    public static IReadOnlyList<MigrationFile> List(string folder)
    {
        var migrations = new List<MigrationFile>();
        foreach (var upFile in Directory.EnumerateFiles(folder))
        {
            var match = UpFileName().Match(Path.GetFileName(upFile));
            if (match.Success)
            {
                var version = int.Parse(match.Groups[1].ValueSpan, CultureInfo.InvariantCulture);
                migrations.Add(new MigrationFile(version, upFile, DownFileOf(upFile)));
            }
        }

        return [.. migrations.OrderBy(migration => migration.Version)];
    }

    private static string DownFileOf(string upFile)
    {
        var downFile = string.Concat(upFile.AsSpan(0, upFile.Length - UpSuffix.Length), DownSuffix);

        return File.Exists(downFile)
            ? downFile
            : throw new InvalidOperationException($"migration {Path.GetFileName(upFile)} has no down file");
    }

    [GeneratedRegex(@"\A([0-9]{4})_[a-z0-9_]+\.up\.sql\z", RegexOptions.CultureInvariant)]
    private static partial Regex UpFileName();
}
