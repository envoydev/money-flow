using System.Text;

namespace MoneyFlow.Server.Files;

/// <summary>Reads and writes the text files that a command works with.</summary>
internal static class SourceText
{
    /// <summary>The number that macOS and Linux give when a part of a path is a file and not a folder.</summary>
    public const int NotAFolder = 20;

    /// <summary>The number that macOS and Linux give when the path to read is a folder.</summary>
    public const int IsAFolder = 21;

    /// <summary>Reads the whole text. A byte order mark stays in it, so a JSON file with one is refused.</summary>
    /// <param name="path">The file.</param>
    /// <returns>Its text.</returns>
    /// <exception cref="IOException">The path is a folder, or goes through a file.</exception>
    public static Task<string> ReadAsync(string path) =>
        NamingFoldersAsync(path, async () => Encoding.UTF8.GetString(await File.ReadAllBytesAsync(path)));

    /// <summary>Writes the whole text, in place of an older file.</summary>
    /// <param name="path">The file.</param>
    /// <param name="text">Its text.</param>
    /// <returns>A task.</returns>
    /// <exception cref="IOException">The path is a folder, or goes through a file.</exception>
    public static Task WriteAsync(string path, string text) => NamingFoldersAsync(path, async () =>
        {
            await File.WriteAllTextAsync(path, text);

            return true;
        });

    /// <summary>.NET says 'access denied' for a folder in place of a file; this says what is wrong.</summary>
    private static async Task<T> NamingFoldersAsync<T>(string path, Func<Task<T>> work)
    {
        try
        {
            return await work();
        }
        catch (UnauthorizedAccessException) when (Directory.Exists(path))
        {
            throw new IOException("a folder is no file", IsAFolder);
        }
        catch (DirectoryNotFoundException) when (File.Exists(Path.GetDirectoryName(path)))
        {
            throw new IOException("a file is no folder", NotAFolder);
        }
    }
}
