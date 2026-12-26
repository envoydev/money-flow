using System.Text;
using System.Text.Json;
using MoneyFlow.Server.Files;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.DataFingerprint;

/// <summary>A saved fingerprint, in a file that only its owner can read.</summary>
internal static class FingerprintFile
{
    private static readonly JsonSerializerOptions Indented = new()
    {
        Encoder = ApiJson.Options.Encoder,
        WriteIndented = true,
        NewLine = "\n",
    };

    /// <summary>Reads a saved fingerprint.</summary>
    /// <param name="path">The file.</param>
    /// <returns>Its parts by name.</returns>
    /// <exception cref="SavedFileError">It cannot be read, or it holds something else.</exception>
    public static async Task<IReadOnlyDictionary<string, string>> ReadAsync(string path)
    {
        var saved = await ParseAsync(path);
        if (
            saved.ValueKind != JsonValueKind.Object
            || !saved.EnumerateObject().Any()
            || saved.EnumerateObject().Any(part => part.Value.ValueKind != JsonValueKind.String)
        )
        {
            throw new SavedFileError("the saved file holds no fingerprint");
        }

        var parts = new OrderedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var part in saved.EnumerateObject())
        {
            parts[JsonText.NameOf(part)] = JsonText.Of(part.Value);
        }

        return parts;
    }

    /// <summary>Saves a fingerprint in a new file.</summary>
    /// <param name="path">The file.</param>
    /// <param name="parts">The parts by name.</param>
    /// <returns>A task that ends when the file is there.</returns>
    /// <exception cref="IOException">The file exists already.</exception>
    public static async Task SaveAsync(string path, IReadOnlyDictionary<string, string> parts)
    {
        var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows())
        {
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        }

        await using var file = new FileStream(path, options);
        await file.WriteAsync(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(parts, Indented) + "\n"));
    }

    private static async Task<JsonElement> ParseAsync(string path)
    {
        try
        {
            return JsonElement.Parse(await SourceText.ReadAsync(path));
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException)
        {
            throw new SavedFileError("the saved fingerprint could not be read", error);
        }
    }
}

/// <summary>A saved fingerprint that cannot be compared.</summary>
internal sealed class SavedFileError(string message, Exception? cause = null) : Exception(message, cause);
