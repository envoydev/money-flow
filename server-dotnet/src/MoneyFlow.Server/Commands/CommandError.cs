using System.Net.Sockets;
using System.Text.Json;
using MoneyFlow.Server.Files;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Commands;

/// <summary>Names an error on a terminal in the words that the commands always used.</summary>
internal static class CommandError
{
    /// <summary>The number that macOS and Linux give when a new file exists already.</summary>
    private const int FileExists = 17;

    /// <summary>Says what kind of error it is, without its message, which can hold private text.</summary>
    /// <param name="error">The error.</param>
    /// <returns>The kind, with the code when it has one.</returns>
    public static string Label(Exception error) =>
        error switch
        {
            JsonException => "SyntaxError",
            FileNotFoundException or DirectoryNotFoundException => "Error ENOENT",
            UnauthorizedAccessException => "Error EACCES",
            IOException { HResult: SourceText.NotAFolder } => "Error ENOTDIR",
            IOException { HResult: SourceText.IsAFolder } => "Error EISDIR",
            _ when IsFileThere(error) => "Error EEXIST",
            _ when error.InnerException is SocketException socket => $"Error {CodeOf(socket.SocketErrorCode)}",
            _ => LoggedError.Label(error),
        };

    /// <summary>Tells whether a new file could not be made because it is there already.</summary>
    /// <param name="error">The error.</param>
    /// <returns>True when the file exists.</returns>
    public static bool IsFileThere(Exception error) => error is IOException { HResult: FileExists };

    private static string CodeOf(SocketError error) =>
        error switch
        {
            SocketError.ConnectionRefused => "ECONNREFUSED",
            SocketError.HostNotFound => "ENOTFOUND",
            _ => error.ToString(),
        };
}
