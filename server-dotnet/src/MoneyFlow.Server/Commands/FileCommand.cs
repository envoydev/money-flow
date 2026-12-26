using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Files;

namespace MoneyFlow.Server.Commands;

/// <summary>What a command that loads a file for one user was told.</summary>
/// <param name="Username">The normalized name of the user.</param>
/// <param name="Path">The file or the folder.</param>
/// <param name="Flags">The flags that were given.</param>
internal sealed record FileCommand(string Username, string Path, IReadOnlySet<string> Flags)
{
    /// <summary>Reads the arguments.</summary>
    /// <param name="args">The arguments, a flag at any place.</param>
    /// <param name="flags">The flags that the command knows.</param>
    /// <returns>The arguments, or null when they are not one user and one path.</returns>
    public static FileCommand? Parse(string[] args, params string[] flags)
    {
        var given = args.Intersect(flags, StringComparer.Ordinal).ToHashSet(StringComparer.Ordinal);
        var names = args.Where(arg => !given.Contains(arg)).ToList();
        if (names is not [var raw, { Length: > 0 } path])
        {
            return null;
        }

        var username = Credentials.NormalizeUsername(raw);

        return username.Length == 0 ? null : new FileCommand(username, path, given);
    }

    /// <summary>Runs the work of a command and names what stops it, without the text of the file.</summary>
    /// <param name="work">The work, which gives the exit code.</param>
    /// <param name="tools">Where the reason goes.</param>
    /// <param name="words">The words of the command.</param>
    /// <returns>The exit code.</returns>
    public static async Task<int> TryAsync(Func<Task<int>> work, CommandTools tools, FailureWords words)
    {
        try
        {
            return await work();
        }
        catch (RowFileError error)
        {
            tools.Err($"bad file - {error.Message} - {words.Stopped}");

            return 1;
        }
#pragma warning disable CA1031 // Whatever stops the command is named on the terminal and becomes the exit code.
        catch (Exception error)
#pragma warning restore CA1031
        {
            tools.Err($"{words.Work} failed: {CommandError.Label(error)} - {words.Stopped}");

            return 1;
        }
    }
}

/// <summary>The words of a failure line.</summary>
/// <param name="Work">What failed.</param>
/// <param name="Stopped">What did not happen.</param>
internal sealed record FailureWords(string Work, string Stopped);
