using System.Text.Json;
using MoneyFlow.Server.Files;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The files of one extraction.</summary>
/// <param name="path">The folder.</param>
internal sealed class ExtractionFolder(string path)
{
    /// <summary>Reads a file of one object.</summary>
    /// <param name="name">The file.</param>
    /// <param name="step">The tool that writes it.</param>
    /// <returns>Its fields.</returns>
    /// <exception cref="ExtractionError">It is missing or holds something else.</exception>
    public async Task<ExtractionFields> ReadAsync(string name, string step) =>
        await FindAsync(name) ?? throw Missing(name, step);

    /// <summary>Reads a file of one object that need not be there.</summary>
    /// <param name="name">The file.</param>
    /// <returns>Its fields, or null when there is no such file.</returns>
    /// <exception cref="ExtractionError">It holds something else.</exception>
    public async Task<ExtractionFields?> FindAsync(string name) =>
        await FindTextAsync(name) is { } text ? new ExtractionFields(name, Parse(name, text)) : null;

    /// <summary>Reads a file with one JSON value on each line.</summary>
    /// <param name="name">The file.</param>
    /// <returns>The values.</returns>
    /// <exception cref="ExtractionError">The file is missing, or a line is no JSON.</exception>
    public async Task<IReadOnlyList<JsonElement>> ReadLinesAsync(string name)
    {
        var text = await FindTextAsync(name) ?? throw Missing(name, "extract");

        return
        [
            .. text.Split('\n')
                .Where(line => WebText.Trim(line).Length > 0)
                .Select((line, index) => Parse($"{name} line {index + 1}", line)),
        ];
    }

    private static ExtractionError Missing(string name, string step) =>
        new($"{name} is missing - run -m tools.sheets.{step} first");

    private async Task<string?> FindTextAsync(string name)
    {
        try
        {
            return await SourceText.ReadAsync(Path.Combine(path, name));
        }
        catch (Exception error) when (error is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
    }

    private static JsonElement Parse(string where, string text)
    {
        try
        {
            return JsonElement.Parse(text);
        }
        catch (JsonException)
        {
            // The parser's own message can quote the text around the mistake.
            throw new ExtractionError($"{where}: not valid JSON");
        }
    }
}
