using MoneyFlow.Server.App;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Commands;

/// <summary>What a command works with.</summary>
/// <param name="Database">The database.</param>
/// <param name="Out">Writes a line of the result.</param>
/// <param name="Err">Writes a line that says why the command stops.</param>
internal sealed record CommandTools(Database Database, Action<string> Out, Action<string> Err)
{
    /// <summary>Runs a command on the database that the environment names.</summary>
    /// <param name="stopped">What did not happen when the settings are wrong.</param>
    /// <param name="command">The command.</param>
    /// <returns>Its exit code, or 1 when it did not start.</returns>
    public static async Task<int> UseAsync(string stopped, Func<CommandTools, Task<int>> command)
    {
        try
        {
            var config = DatabaseConfig.Parse(Settings.FromEnvironment());
            await using var database = new Database(config, TimeProvider.System, error =>
                Console.Error.WriteLine($"idle database client failed: {CommandError.Label(error)}")
            );

            return await command(new CommandTools(database, Console.Out.WriteLine, Console.Error.WriteLine));
        }
        catch (ConfigError error)
        {
            await Console.Error.WriteLineAsync($"{error.Message} - {stopped}");

            return 1;
        }
    }
}
